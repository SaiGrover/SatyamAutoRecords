import { randomUUID } from 'node:crypto';
import pg from 'pg';

export const DB_PORT = 54329;
const CONNECTION = `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`;

const open: pg.Client[] = [];

async function connect(): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: CONNECTION });
  await client.connect();
  open.push(client);
  return client;
}

/** Superuser connection (bypasses RLS). Only for arranging and inspecting test data. */
export const admin = connect;

/** A connection that behaves like a signed-in Supabase user (role + JWT subject). */
export async function sessionFor(userId: string): Promise<pg.Client> {
  const client = await connect();
  await client.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: userId, role: 'authenticated' })]);
  await client.query('set role authenticated');
  return client;
}

/** A connection that behaves like an unauthenticated visitor holding only the public key. */
export async function anonSession(): Promise<pg.Client> {
  const client = await connect();
  await client.query('set role anon');
  return client;
}

/** A signed-in role with no JWT subject (expired / missing session). */
export async function authenticatedWithoutUser(): Promise<pg.Client> {
  const client = await connect();
  await client.query('set role authenticated');
  return client;
}

export async function closeAll() {
  await Promise.all(open.splice(0).map((c) => c.end().catch(() => {})));
}

export interface TestOwner {
  userId: string;
  businessId: string;
  db: pg.Client;
}

/** Creates an Auth user (which provisions a business through the trigger) and a session for it. */
export async function createOwner(): Promise<TestOwner> {
  const root = await admin();
  const { rows } = await root.query(`insert into auth.users (email) values ($1) returning id`, [`${randomUUID()}@example.test`]);
  const userId = rows[0].id as string;
  const business = await root.query(`select id from public.businesses where owner_id = $1`, [userId]);
  return { userId, businessId: business.rows[0].id, db: await sessionFor(userId) };
}

function encode(value: unknown) {
  return value !== null && typeof value === 'object' && !(value instanceof Date) ? JSON.stringify(value) : value;
}

function callSql(fn: string, args: Record<string, unknown>) {
  const keys = Object.keys(args);
  return {
    text: `public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})`,
    values: keys.map((k) => encode(args[k])),
  };
}

/** Calls a scalar / jsonb function the way supabase.rpc() would. */
export async function rpc<T = any>(db: pg.Client, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { text, values } = callSql(fn, args);
  const { rows } = await db.query(`select ${text} as result`, values);
  return rows[0].result as T;
}

/** Calls a set-returning function. */
export async function rpcRows<T = any>(db: pg.Client, fn: string, args: Record<string, unknown> = {}): Promise<T[]> {
  const { text, values } = callSql(fn, args);
  const { rows } = await db.query(`select * from ${text}`, values);
  return rows as T[];
}

export async function today(): Promise<string> {
  const root = await admin();
  const { rows } = await root.query(`select private.today()::text as d`);
  return rows[0].d;
}

export function daysFrom(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ------------------------------- factories ----------------------------------

export async function createClient(owner: TestOwner, name: string, extra: Record<string, unknown> = {}): Promise<string> {
  return rpc<string>(owner.db, 'create_client', { p_client: { business_name: name }, ...extra });
}

let invoiceCounter = 0;

export interface InvoiceInput {
  clientId: string;
  amount: number;
  initialPayment?: number;
  invoiceNumber?: string;
  date?: string;
  dueDate?: string | null;
  key?: string;
  items?: { item_description: string; quantity: number; unit_price: number }[];
  method?: string | null;
}

export async function createInvoice(owner: TestOwner, input: InvoiceInput) {
  const date = input.date ?? (await today());
  return rpc<{ transaction_id: string; payment_id: string | null; duplicate: boolean; total_amount: number }>(
    owner.db,
    'create_transaction_with_initial_payment',
    {
      p_client_id: input.clientId,
      p_invoice_number: input.invoiceNumber ?? `T-${++invoiceCounter}-${randomUUID().slice(0, 8)}`,
      p_transaction_date: date,
      p_due_date: input.dueDate === undefined ? null : input.dueDate,
      p_description: null,
      p_notes: null,
      p_items: input.items ?? [{ item_description: 'Brake pads', quantity: 1, unit_price: input.amount }],
      p_initial_payment: input.initialPayment ?? 0,
      p_payment_method: input.method === undefined ? 'cash' : input.method,
      p_payment_reference: null,
      p_idempotency_key: input.key ?? randomUUID(),
    },
  );
}

export async function pay(owner: TestOwner, transactionId: string, amount: number, key: string = randomUUID(), db = owner.db) {
  return rpc<{ payment_id: string; duplicate: boolean }>(db, 'record_payment', {
    p_transaction_id: transactionId,
    p_amount: amount,
    p_payment_date: await today(),
    p_payment_method: 'upi',
    p_reference_number: null,
    p_notes: null,
    p_idempotency_key: key,
  });
}

export async function invoiceBalance(owner: TestOwner, transactionId: string) {
  const { rows } = await owner.db.query(
    `select total_amount, paid_amount, balance, status, is_overdue from public.transaction_balances where id = $1`,
    [transactionId],
  );
  const r = rows[0];
  return { total: Number(r.total_amount), paid: Number(r.paid_amount), balance: Number(r.balance), status: r.status as string, isOverdue: r.is_overdue as boolean };
}

export async function clientBalance(owner: TestOwner, clientId: string) {
  const { rows } = await owner.db.query(`select * from public.client_balances where id = $1`, [clientId]);
  const r = rows[0];
  return {
    opening: Number(r.opening_balance),
    orders: Number(r.total_orders),
    purchases: Number(r.total_purchases),
    paid: Number(r.total_paid),
    outstanding: Number(r.outstanding),
    overdue: Number(r.overdue_amount),
    status: r.status as string,
  };
}

/** Runs a query that is expected to fail and returns the Postgres error. */
export async function expectDbError(promise: Promise<unknown>): Promise<{ message: string; code: string; detail?: string; hint?: string }> {
  try {
    await promise;
  } catch (error) {
    return error as any;
  }
  throw new Error('Expected the database to reject this, but it succeeded.');
}
