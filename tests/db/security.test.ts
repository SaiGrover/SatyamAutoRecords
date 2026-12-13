import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  admin, anonSession, authenticatedWithoutUser, closeAll, createClient, createInvoice, createOwner,
  expectDbError, pay, rpc, rpcRows, today, type TestOwner,
} from './harness';

afterAll(closeAll);

let alice: TestOwner;
let bob: TestOwner;
let aliceClient: string;
let aliceInvoice: string;
let alicePayment: string;

beforeAll(async () => {
  alice = await createOwner();
  bob = await createOwner();
  aliceClient = await createClient(alice, 'Sharma Auto Parts', { p_opening_balance: 500 });
  const inv = await createInvoice(alice, { clientId: aliceClient, amount: 10000, initialPayment: 1000 });
  aliceInvoice = inv.transaction_id;
  alicePayment = inv.payment_id!;
  await createClient(bob, 'Bob Only Motors');
});

const TABLES = [
  'businesses', 'clients', 'transactions', 'transaction_items', 'payments', 'payment_allocations',
  'opening_balances', 'company_settings', 'audit_logs',
];
const VIEWS = ['transaction_balances', 'opening_balance_balances', 'client_balances', 'payment_details', 'payment_allocation_details'];

describe('row level security', () => {
  it('is enabled on every table in the public schema', async () => {
    const root = await admin();
    const { rows } = await root.query(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
    expect(rows).toEqual([]);
  });

  it('every view runs with the privileges of the caller', async () => {
    const root = await admin();
    const { rows } = await root.query(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'v'
         and not coalesce(c.reloptions::text[] @> array['security_invoker=true'], false)`);
    expect(rows).toEqual([]);
  });

  it('an owner sees only their own rows in every table and view', async () => {
    for (const relation of [...TABLES, ...VIEWS]) {
      const mine = await alice.db.query(`select count(*)::int as n from public.${relation} where business_id = $1`, [alice.businessId]).catch(async () =>
        alice.db.query(`select count(*)::int as n from public.${relation} where id = $1`, [alice.businessId]));
      const leaked = await bob.db.query(
        relation === 'businesses'
          ? `select count(*)::int as n from public.businesses where id = $1`
          : `select count(*)::int as n from public.${relation} where business_id = $1`,
        [alice.businessId]);
      expect({ relation, rows: mine.rows[0].n > 0 }).toEqual({ relation, rows: true });
      expect({ relation, leaked: leaked.rows[0].n }).toEqual({ relation, leaked: 0 });
    }
  });

  it('search and reports never return another business\'s clients', async () => {
    expect(await rpcRows(bob.db, 'search_similar_clients', { p_query: 'Sharma Auto Parts' })).toHaveLength(0);
    expect(await rpcRows(bob.db, 'get_outstanding_report')).toHaveLength(0);
    expect(await rpc(bob.db, 'get_client_financial_summary', { p_client_id: aliceClient })).toBeNull();
    // The same name may exist independently in two businesses.
    expect(await createClient(bob, 'Sharma Auto Parts')).not.toBe(aliceClient);
  });

  it('write functions refuse to touch another business\'s records', async () => {
    expect((await expectDbError(pay(bob, aliceInvoice, 100))).detail).toBe('NOT_FOUND');
    expect((await expectDbError(createInvoice(bob, { clientId: aliceClient, amount: 100 }))).detail).toBe('NOT_FOUND');
    expect((await expectDbError(rpc(bob.db, 'void_payment', { p_payment_id: alicePayment, p_reason: 'x' }))).detail).toBe('NOT_FOUND');
    expect((await expectDbError(rpc(bob.db, 'void_transaction', { p_transaction_id: aliceInvoice, p_reason: 'x' }))).detail).toBe('NOT_FOUND');
    expect((await expectDbError(rpc(bob.db, 'set_opening_balance', { p_client_id: aliceClient, p_amount: 5 }))).detail).toBe('NOT_FOUND');
    expect((await expectDbError(rpc(bob.db, 'update_transaction_details', {
      p_transaction_id: aliceInvoice, p_due_date: null, p_description: 'x', p_notes: null }))).detail).toBe('NOT_FOUND');

    const bobClient = await createClient(bob, 'Cross Tenant Traders');
    const cross = await expectDbError(rpc(bob.db, 'allocate_payment_to_invoices', {
      p_client_id: bobClient, p_amount: 100, p_payment_date: await today(), p_payment_method: 'cash',
      p_reference_number: null, p_notes: null,
      p_allocations: [{ transaction_id: aliceInvoice, amount: 100 }], p_idempotency_key: randomUUID(),
    }));
    expect(cross.detail).toBe('NOT_FOUND');
  });

  it('updates through RLS cannot reach another business', async () => {
    const updated = await bob.db.query(`update public.clients set phone = '999' where id = $1`, [aliceClient]);
    expect(updated.rowCount).toBe(0);
    const settings = await bob.db.query(`update public.company_settings set company_name = 'Hacked' where business_id = $1`, [alice.businessId]);
    expect(settings.rowCount).toBe(0);
  });
});

describe('direct table writes are blocked for the application role', () => {
  const attempts: [string, string][] = [
    ['insert a payment', `insert into public.payments (business_id, client_id, payment_date, amount, payment_method, idempotency_key)
                           values ('$B', '$C', current_date, 1, 'cash', gen_random_uuid())`],
    ['insert an allocation', `insert into public.payment_allocations (business_id, payment_id, transaction_id, allocated_amount)
                               values ('$B', '$P', '$T', 1)`],
    ['insert a transaction', `insert into public.transactions (business_id, client_id, invoice_number, transaction_date, total_amount, idempotency_key)
                               values ('$B', '$C', 'X-1', current_date, 1, gen_random_uuid())`],
    ['change an invoice total', `update public.transactions set total_amount = 1 where id = '$T'`],
    ['change a payment amount', `update public.payments set amount = 999999 where id = '$P'`],
    ['mark a payment void directly', `update public.payments set voided_at = now() where id = '$P'`],
    ['delete a transaction', `delete from public.transactions where id = '$T'`],
    ['delete a payment', `delete from public.payments where id = '$P'`],
    ['delete a client', `delete from public.clients where id = '$C'`],
    ['insert a client directly', `insert into public.clients (business_id, business_name) values ('$B', 'Sneaky')`],
    ['move a client to another business', `update public.clients set business_id = gen_random_uuid() where id = '$C'`],
    ['edit an opening balance', `update public.opening_balances set amount = 1 where client_id = '$C'`],
    ['write an audit log', `insert into public.audit_logs (business_id, entity_type, entity_id, action) values ('$B', 'x', gen_random_uuid(), 'x')`],
    ['erase the audit log', `delete from public.audit_logs where business_id = '$B'`],
    ['create a second business', `insert into public.businesses (owner_id) values (gen_random_uuid())`],
  ];

  it.each(attempts)('cannot %s', async (_label, sql) => {
    const statement = sql.replaceAll('$B', alice.businessId).replaceAll('$C', aliceClient).replaceAll('$T', aliceInvoice).replaceAll('$P', alicePayment);
    const error = await expectDbError(alice.db.query(statement));
    expect(error.code).toBe('42501'); // insufficient_privilege
  });

  it('non-financial client details can still be edited, and the normalized name follows', async () => {
    const id = await createClient(alice, 'Editable Motors');
    await alice.db.query(`update public.clients set business_name = 'Editable Motor-Works', phone = '9810000000' where id = $1`, [id]);
    const { rows } = await alice.db.query(`select normalized_business_name, phone from public.clients where id = $1`, [id]);
    expect(rows[0]).toEqual({ normalized_business_name: 'editable motor works', phone: '9810000000' });
    // ...but not into an exact duplicate of another client.
    const error = await expectDbError(alice.db.query(`update public.clients set business_name = 'SHARMA auto-parts' where id = $1`, [id]));
    expect(error.code).toBe('23505');
  });

  it('even privileged code cannot delete or rewrite financial history', async () => {
    const root = await admin();
    expect((await expectDbError(root.query(`delete from public.payments where id = $1`, [alicePayment]))).detail).toBe('DELETE_FORBIDDEN');
    expect((await expectDbError(root.query(`update public.payments set amount = 5 where id = $1`, [alicePayment]))).detail).toBe('IMMUTABLE_FIELD');
    expect((await expectDbError(root.query(`update public.transactions set total_amount = 5 where id = $1`, [aliceInvoice]))).detail).toBe('IMMUTABLE_FIELD');
    expect((await expectDbError(root.query(`update public.payment_allocations set allocated_amount = 5 where payment_id = $1`, [alicePayment]))).detail).toBe('UPDATE_FORBIDDEN');
    expect((await expectDbError(root.query(`delete from public.audit_logs where business_id = $1`, [alice.businessId]))).detail).toBe('DELETE_FORBIDDEN');
  });

  it('the commit-time constraint stops over-allocation even if written by privileged code', async () => {
    const root = await admin();
    const error = await expectDbError((async () => {
      await root.query('begin');
      try {
        const p = await root.query(
          `insert into public.payments (business_id, client_id, payment_date, amount, payment_method, idempotency_key)
           values ($1, $2, current_date, 50000, 'cash', gen_random_uuid()) returning id`, [alice.businessId, aliceClient]);
        await root.query(
          `insert into public.payment_allocations (business_id, payment_id, transaction_id, allocated_amount) values ($1, $2, $3, 50000)`,
          [alice.businessId, p.rows[0].id, aliceInvoice]);
        await root.query('commit');
      } catch (e) {
        await root.query('rollback');
        throw e;
      }
    })());
    expect(error.detail).toBe('OVERPAYMENT');
  });
});

describe('authentication', () => {
  it('the public (anon) key can read nothing and call nothing', async () => {
    const anon = await anonSession();
    for (const relation of [...TABLES, ...VIEWS]) {
      expect({ relation, code: (await expectDbError(anon.query(`select 1 from public.${relation} limit 1`))).code }).toEqual({ relation, code: '42501' });
    }
    const calls = [
      `select * from public.search_similar_clients('sharma')`,
      `select public.create_client('{"business_name":"x"}'::jsonb)`,
      `select public.record_payment(gen_random_uuid(), 1, current_date, 'cash', null, null, gen_random_uuid())`,
      `select * from public.get_outstanding_report()`,
      `select public.suggest_invoice_number()`,
      `select private.current_business_id()`,
    ];
    for (const sql of calls) {
      expect({ sql, code: (await expectDbError(anon.query(sql))).code }).toEqual({ sql, code: '42501' });
    }
  });

  it('only the intended functions are executable by signed-in users', async () => {
    const root = await admin();
    const { rows } = await root.query(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute') order by 1`);
    expect(rows.map((r) => r.proname)).toEqual([
      'allocate_payment_to_invoices', 'create_client', 'create_transaction_with_initial_payment',
      'find_clients_by_phone', 'get_client_financial_summary', 'get_outstanding_report', 'keep_alive', 'normalize_business_name', 'record_payment',
      'search_similar_clients', 'set_opening_balance', 'suggest_invoice_number', 'update_transaction_details',
      'void_payment', 'void_transaction',
    ]);
    // The only thing the public key may call is the data-free keep-alive ping.
    const anon = await root.query(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'execute')`);
    expect(anon.rows.map((r) => r.proname)).toEqual(['keep_alive']);
    const visitor = await anonSession();
    expect((await visitor.query('select public.keep_alive() as t')).rows[0].t).toBeInstanceOf(Date);
  });

  it('every SECURITY DEFINER function pins an empty search_path', async () => {
    const root = await admin();
    const { rows } = await root.query(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'private') and p.prosecdef
         and not coalesce(p.proconfig @> array['search_path=""'], false)`);
    expect(rows).toEqual([]);
  });

  it('a session without a user is rejected by write functions and sees no data', async () => {
    const ghost = await authenticatedWithoutUser();
    const error = await expectDbError(rpc(ghost, 'create_client', { p_client: { business_name: 'Ghost Motors' } }));
    expect(error.detail).toBe('NOT_AUTHENTICATED');
    expect((await expectDbError(rpc(ghost, 'record_payment', {
      p_transaction_id: aliceInvoice, p_amount: 1, p_payment_date: await today(), p_payment_method: 'cash',
      p_reference_number: null, p_notes: null, p_idempotency_key: randomUUID() }))).detail).toBe('NOT_AUTHENTICATED');
    expect((await ghost.query(`select count(*)::int as n from public.clients`)).rows[0].n).toBe(0);
    expect((await ghost.query(`select count(*)::int as n from public.transaction_balances`)).rows[0].n).toBe(0);
  });

  it('a new user automatically gets exactly one business and a settings row', async () => {
    const fresh = await createOwner();
    const { rows } = await fresh.db.query(`select company_name, gstin from public.company_settings`);
    expect(rows).toHaveLength(1);
    expect(rows[0].company_name).toBe('Satyam Auto Store');
  });
});

describe('audit log', () => {
  it('records who did what for clients, invoices, items, payments and allocations', async () => {
    const owner = await createOwner();
    const clientId = await createClient(owner, 'Audited Motors', { p_opening_balance: 100 });
    const inv = await createInvoice(owner, { clientId, amount: 1000, initialPayment: 200 });
    await owner.db.query(`update public.clients set phone = '98100' where id = $1`, [clientId]);
    await rpc(owner.db, 'void_payment', { p_payment_id: inv.payment_id, p_reason: 'Entered twice' });

    const { rows } = await owner.db.query(`select entity_type, action, user_id, entity_id, previous_data, new_data from public.audit_logs order by created_at, entity_type`);
    const seen = rows.map((r) => `${r.entity_type}:${r.action}`);
    for (const expected of [
      'clients:insert', 'opening_balances:insert', 'transactions:insert', 'transaction_items:insert',
      'payments:insert', 'payment_allocations:insert', 'clients:update', 'payments:void',
    ]) {
      expect(seen).toContain(expected);
    }
    // (the settings row is provisioned by the sign-up trigger, before any session exists)
    expect(rows.filter((r) => r.entity_type !== 'company_settings').every((r) => r.user_id === owner.userId)).toBe(true);

    const payment = rows.find((r) => r.entity_type === 'payments' && r.action === 'insert');
    expect(payment.entity_id).toBe(inv.payment_id);
    expect(Number(payment.new_data.amount)).toBe(200);

    const edit = rows.find((r) => r.entity_type === 'clients' && r.action === 'update');
    expect(edit.previous_data.phone).toBeNull();
    expect(edit.new_data.phone).toBe('98100');

    const voided = rows.find((r) => r.action === 'void');
    expect(voided.new_data.void_reason).toBe('Entered twice');
  });

  it('a failed operation leaves no audit entries behind', async () => {
    const owner = await createOwner();
    const clientId = await createClient(owner, 'Rollback Motors');
    const before = (await owner.db.query(`select count(*)::int as n from public.audit_logs`)).rows[0].n;
    await expectDbError(createInvoice(owner, { clientId, amount: 100, initialPayment: 500 }));
    expect((await owner.db.query(`select count(*)::int as n from public.audit_logs`)).rows[0].n).toBe(before);
  });
});
