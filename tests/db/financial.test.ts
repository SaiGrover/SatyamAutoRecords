import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  clientBalance, closeAll, createClient, createInvoice, createOwner, daysFrom, expectDbError,
  invoiceBalance, pay, rpc, rpcRows, sessionFor, today, type TestOwner,
} from './harness';

afterAll(closeAll);

let owner: TestOwner;
let seq = 0;
const newClient = () => createClient(owner, `Ledger Client ${++seq} ${randomUUID().slice(0, 6)}`, { p_confirm_distinct: true });

beforeAll(async () => {
  owner = await createOwner();
});

describe('invoice balances', () => {
  it('₹10,000 order, ₹0 paid = ₹10,000 outstanding', async () => {
    const inv = await createInvoice(owner, { clientId: await newClient(), amount: 10000 });
    expect(await invoiceBalance(owner, inv.transaction_id)).toMatchObject({ total: 10000, paid: 0, balance: 10000, status: 'unpaid' });
  });

  it('₹10,000 order, ₹4,000 paid = ₹6,000 outstanding', async () => {
    const inv = await createInvoice(owner, { clientId: await newClient(), amount: 10000, initialPayment: 4000 });
    expect(inv.payment_id).toBeTruthy();
    expect(await invoiceBalance(owner, inv.transaction_id)).toMatchObject({ paid: 4000, balance: 6000, status: 'partial' });
  });

  it('₹10,000 order, ₹10,000 paid = ₹0 outstanding', async () => {
    const inv = await createInvoice(owner, { clientId: await newClient(), amount: 10000, initialPayment: 10000 });
    expect(await invoiceBalance(owner, inv.transaction_id)).toMatchObject({ paid: 10000, balance: 0, status: 'paid' });
  });

  it('₹10,000 order, ₹4,000 + ₹3,000 paid = ₹3,000 outstanding', async () => {
    const inv = await createInvoice(owner, { clientId: await newClient(), amount: 10000, initialPayment: 4000 });
    await pay(owner, inv.transaction_id, 3000);
    expect(await invoiceBalance(owner, inv.transaction_id)).toMatchObject({ paid: 7000, balance: 3000, status: 'partial' });
  });

  it('₹50,000 invoice paid in three parts leaves ₹15,000', async () => {
    const inv = await createInvoice(owner, { clientId: await newClient(), amount: 50000 });
    for (const amount of [10000, 15000, 10000]) await pay(owner, inv.transaction_id, amount);
    expect(await invoiceBalance(owner, inv.transaction_id)).toMatchObject({ paid: 35000, balance: 15000, status: 'partial' });
  });

  it('aggregates multiple invoices and an opening balance per client', async () => {
    const clientId = await createClient(owner, `Aggregate ${randomUUID()}`, { p_opening_balance: 2000, p_confirm_distinct: true });
    const a = await createInvoice(owner, { clientId, amount: 10000, initialPayment: 4000 });
    await createInvoice(owner, { clientId, amount: 5500.75 });
    await createInvoice(owner, { clientId, amount: 1200, initialPayment: 1200 });
    await pay(owner, a.transaction_id, 1000);

    expect(await clientBalance(owner, clientId)).toMatchObject({
      opening: 2000, orders: 3, purchases: 16700.75, paid: 6200, outstanding: 12500.75, status: 'outstanding',
    });
    const summary = await rpc(owner.db, 'get_client_financial_summary', { p_client_id: clientId });
    expect(summary).toMatchObject({ total_orders: 3, outstanding: 12500.75, paid_invoices: 1, partial_invoices: 1, unpaid_invoices: 1 });
  });

  it('computes the total on the server from line items, with paise rounding', async () => {
    const inv = await createInvoice(owner, {
      clientId: await newClient(),
      amount: 0,
      items: [
        { item_description: 'Engine oil 1L', quantity: 3, unit_price: 333.33 },
        { item_description: 'Oil filter', quantity: 2.5, unit_price: 99.99 },
      ],
    });
    // 999.99 + 249.98 (249.975 rounded half-up)
    expect(Number(inv.total_amount)).toBe(1249.97);
    const { rows } = await owner.db.query(
      `select item_description, line_total from public.transaction_items where transaction_id = $1 order by position`, [inv.transaction_id]);
    expect(rows.map((r) => Number(r.line_total))).toEqual([999.99, 249.98]);
    const { rows: tx } = await owner.db.query(`select description from public.transactions where id = $1`, [inv.transaction_id]);
    expect(tx[0].description).toBe('Engine oil 1L, Oil filter');
  });

  it('flags an unpaid invoice as overdue only after its due date', async () => {
    const t = await today();
    const clientId = await newClient();
    const late = await createInvoice(owner, { clientId, amount: 800, date: daysFrom(t, -40), dueDate: daysFrom(t, -10) });
    const notYet = await createInvoice(owner, { clientId, amount: 500, date: daysFrom(t, -5), dueDate: daysFrom(t, 10) });
    const settled = await createInvoice(owner, { clientId, amount: 300, date: daysFrom(t, -40), dueDate: daysFrom(t, -10), initialPayment: 300 });

    expect((await invoiceBalance(owner, late.transaction_id)).isOverdue).toBe(true);
    expect((await invoiceBalance(owner, notYet.transaction_id)).isOverdue).toBe(false);
    expect((await invoiceBalance(owner, settled.transaction_id)).isOverdue).toBe(false);
    expect(await clientBalance(owner, clientId)).toMatchObject({ overdue: 800, status: 'overdue', outstanding: 1300 });

    const report = await rpcRows(owner.db, 'get_outstanding_report', { p_only_overdue: true });
    const row = report.find((r) => r.client_id === clientId);
    expect(Number(row.outstanding)).toBe(1300);
    expect(row.days_overdue).toBe(10);
  });
});

describe('validation and atomicity', () => {
  it('rejects an initial payment larger than the order', async () => {
    const clientId = await newClient();
    const error = await expectDbError(createInvoice(owner, { clientId, amount: 1000, initialPayment: 1000.01 }));
    expect(error.detail).toBe('OVERPAYMENT');
    expect((await clientBalance(owner, clientId)).orders).toBe(0);
  });

  it('rejects negative, zero and malformed amounts', async () => {
    const clientId = await newClient();
    const bad = [
      [{ item_description: 'x', quantity: -1, unit_price: 10 }],
      [{ item_description: 'x', quantity: 1, unit_price: -10 }],
      [{ item_description: 'x', quantity: 0, unit_price: 10 }],
      [{ item_description: ' ', quantity: 1, unit_price: 10 }],
      [{ item_description: 'x', quantity: 1, unit_price: 10.005 }],
      [{ item_description: 'free', quantity: 1, unit_price: 0 }],
      [],
    ];
    for (const items of bad) {
      const error = await expectDbError(createInvoice(owner, { clientId, amount: 0, items }));
      expect(error.detail).toBe('VALIDATION');
    }
    const inv = await createInvoice(owner, { clientId, amount: 100 });
    for (const amount of [0, -5, 10.001]) {
      expect((await expectDbError(pay(owner, inv.transaction_id, amount))).detail).toBe('VALIDATION');
    }
  });

  it('rejects invalid dates', async () => {
    const t = await today();
    const clientId = await newClient();
    expect((await expectDbError(createInvoice(owner, { clientId, amount: 100, date: daysFrom(t, 2) }))).detail).toBe('VALIDATION');
    expect((await expectDbError(createInvoice(owner, { clientId, amount: 100, date: t, dueDate: daysFrom(t, -1) }))).detail).toBe('VALIDATION');
  });

  it('rejects a duplicate invoice number, ignoring case and spaces, across clients', async () => {
    const number = `DUP-${randomUUID().slice(0, 8)}`;
    await createInvoice(owner, { clientId: await newClient(), amount: 100, invoiceNumber: number });
    const error = await expectDbError(createInvoice(owner, { clientId: await newClient(), amount: 100, invoiceNumber: `  ${number.toLowerCase()} ` }));
    expect(error.detail).toBe('DUPLICATE_INVOICE');
  });

  it('rolls back the invoice and its items when the initial payment fails', async () => {
    const clientId = await newClient();
    const number = `ATOMIC-${randomUUID().slice(0, 8)}`;
    const error = await expectDbError(
      createInvoice(owner, { clientId, amount: 5000, initialPayment: 1000, invoiceNumber: number, method: 'barter' }),
    );
    expect(error.detail).toBe('VALIDATION');
    const { rows } = await owner.db.query(`select count(*)::int as n from public.transactions where invoice_number = $1`, [number]);
    expect(rows[0].n).toBe(0);
    const items = await owner.db.query(
      `select count(*)::int as n from public.transaction_items i join public.transactions t on t.id = i.transaction_id where t.client_id = $1`, [clientId]);
    expect(items.rows[0].n).toBe(0);
  });

  it('refuses a transaction for a missing client', async () => {
    const error = await expectDbError(createInvoice(owner, { clientId: randomUUID(), amount: 100 }));
    expect(error.detail).toBe('NOT_FOUND');
  });

  it('suggests the next invoice number', async () => {
    const fresh = await createOwner();
    expect(await rpc(fresh.db, 'suggest_invoice_number')).toBe('INV-0001');
    const clientId = await createClient(fresh, 'Numbering Motors');
    await createInvoice(fresh, { clientId, amount: 10, invoiceNumber: 'INV-0041' });
    await createInvoice(fresh, { clientId, amount: 10, invoiceNumber: 'inv-7' });
    expect(await rpc(fresh.db, 'suggest_invoice_number')).toBe('INV-0042');
  });
});

describe('overpayment prevention', () => {
  it('rejects a payment above the remaining balance and accepts the exact balance', async () => {
    const inv = await createInvoice(owner, { clientId: await newClient(), amount: 10000, initialPayment: 4000 });
    const error = await expectDbError(pay(owner, inv.transaction_id, 6000.01));
    expect(error.detail).toBe('OVERPAYMENT');
    expect((await invoiceBalance(owner, inv.transaction_id)).paid).toBe(4000);

    await pay(owner, inv.transaction_id, 6000);
    expect(await invoiceBalance(owner, inv.transaction_id)).toMatchObject({ balance: 0, status: 'paid' });
    expect((await expectDbError(pay(owner, inv.transaction_id, 1))).detail).toBe('OVERPAYMENT');
  });

  it('rejects future-dated payments', async () => {
    const inv = await createInvoice(owner, { clientId: await newClient(), amount: 100 });
    const error = await expectDbError(rpc(owner.db, 'record_payment', {
      p_transaction_id: inv.transaction_id, p_amount: 50, p_payment_date: daysFrom(await today(), 1),
      p_payment_method: 'cash', p_reference_number: null, p_notes: null, p_idempotency_key: randomUUID(),
    }));
    expect(error.detail).toBe('VALIDATION');
  });
});

describe('duplicate submissions (idempotency)', () => {
  it('a repeated payment request with the same key is recorded once', async () => {
    const inv = await createInvoice(owner, { clientId: await newClient(), amount: 10000 });
    const key = randomUUID();
    const first = await pay(owner, inv.transaction_id, 2500, key);
    const second = await pay(owner, inv.transaction_id, 2500, key);
    expect(first.duplicate).toBe(false);
    expect(second).toEqual({ payment_id: first.payment_id, duplicate: true });
    expect((await invoiceBalance(owner, inv.transaction_id)).paid).toBe(2500);
  });

  it('a repeated invoice request with the same key creates one invoice and one initial payment', async () => {
    const clientId = await newClient();
    const key = randomUUID();
    const number = `IDEM-${randomUUID().slice(0, 8)}`;
    const first = await createInvoice(owner, { clientId, amount: 900, initialPayment: 300, key, invoiceNumber: number });
    const second = await createInvoice(owner, { clientId, amount: 900, initialPayment: 300, key, invoiceNumber: number });
    expect(second.duplicate).toBe(true);
    expect(second.transaction_id).toBe(first.transaction_id);
    expect(second.payment_id).toBe(first.payment_id);
    expect(await clientBalance(owner, clientId)).toMatchObject({ orders: 1, purchases: 900, paid: 300, outstanding: 600 });
  });
});

describe('multi-invoice payment allocation', () => {
  it('applies one ₹20,000 receipt to two of three invoices', async () => {
    const clientId = await newClient();
    const one = await createInvoice(owner, { clientId, amount: 10000 });
    const two = await createInvoice(owner, { clientId, amount: 15000 });
    const three = await createInvoice(owner, { clientId, amount: 5000 });

    const result = await rpc(owner.db, 'allocate_payment_to_invoices', {
      p_client_id: clientId, p_amount: 20000, p_payment_date: await today(), p_payment_method: 'bank_transfer',
      p_reference_number: 'NEFT123', p_notes: null,
      p_allocations: [
        { transaction_id: one.transaction_id, amount: 10000 },
        { transaction_id: two.transaction_id, amount: 10000 },
      ],
      p_idempotency_key: randomUUID(),
    });

    expect(await invoiceBalance(owner, one.transaction_id)).toMatchObject({ balance: 0, status: 'paid' });
    expect(await invoiceBalance(owner, two.transaction_id)).toMatchObject({ balance: 5000, status: 'partial' });
    expect(await invoiceBalance(owner, three.transaction_id)).toMatchObject({ balance: 5000, status: 'unpaid' });

    // The receipt is stored once; allocations are separate rows.
    const receipts = await owner.db.query(`select amount, allocation_count from public.payment_details where id = $1`, [result.payment_id]);
    expect(Number(receipts.rows[0].amount)).toBe(20000);
    expect(receipts.rows[0].allocation_count).toBe(2);
    expect(await clientBalance(owner, clientId)).toMatchObject({ purchases: 30000, paid: 20000, outstanding: 10000 });
  });

  it('rejects allocations that do not add up to the receipt', async () => {
    const clientId = await newClient();
    const inv = await createInvoice(owner, { clientId, amount: 1000 });
    const error = await expectDbError(rpc(owner.db, 'allocate_payment_to_invoices', {
      p_client_id: clientId, p_amount: 500, p_payment_date: await today(), p_payment_method: 'cash',
      p_reference_number: null, p_notes: null,
      p_allocations: [{ transaction_id: inv.transaction_id, amount: 400 }], p_idempotency_key: randomUUID(),
    }));
    expect(error.detail).toBe('ALLOCATION_MISMATCH');
  });

  it('rejects the whole receipt if any single allocation overpays an invoice', async () => {
    const clientId = await newClient();
    const a = await createInvoice(owner, { clientId, amount: 1000 });
    const b = await createInvoice(owner, { clientId, amount: 1000 });
    const error = await expectDbError(rpc(owner.db, 'allocate_payment_to_invoices', {
      p_client_id: clientId, p_amount: 1600, p_payment_date: await today(), p_payment_method: 'cash',
      p_reference_number: null, p_notes: null,
      p_allocations: [{ transaction_id: a.transaction_id, amount: 500 }, { transaction_id: b.transaction_id, amount: 1100 }],
      p_idempotency_key: randomUUID(),
    }));
    expect(error.detail).toBe('OVERPAYMENT');
    expect((await clientBalance(owner, clientId)).paid).toBe(0);
  });

  it('rejects the same invoice listed twice and invoices of another client', async () => {
    const clientId = await newClient();
    const inv = await createInvoice(owner, { clientId, amount: 1000 });
    const other = await createInvoice(owner, { clientId: await newClient(), amount: 1000 });
    const base = { p_client_id: clientId, p_payment_date: await today(), p_payment_method: 'cash', p_reference_number: null, p_notes: null };

    const twice = await expectDbError(rpc(owner.db, 'allocate_payment_to_invoices', {
      ...base, p_amount: 400,
      p_allocations: [{ transaction_id: inv.transaction_id, amount: 200 }, { transaction_id: inv.transaction_id, amount: 200 }],
      p_idempotency_key: randomUUID(),
    }));
    expect(twice.detail).toBe('VALIDATION');

    const foreign = await expectDbError(rpc(owner.db, 'allocate_payment_to_invoices', {
      ...base, p_amount: 200, p_allocations: [{ transaction_id: other.transaction_id, amount: 200 }], p_idempotency_key: randomUUID(),
    }));
    expect(foreign.detail).toBe('NOT_FOUND');
  });

  it('pays down an opening balance like an invoice, without overpaying it', async () => {
    const clientId = await createClient(owner, `Opening ${randomUUID()}`, { p_opening_balance: 3000, p_confirm_distinct: true });
    const { rows } = await owner.db.query(`select id from public.opening_balances where client_id = $1`, [clientId]);
    const base = { p_client_id: clientId, p_payment_date: await today(), p_payment_method: 'cheque', p_reference_number: '000123', p_notes: null };

    await rpc(owner.db, 'allocate_payment_to_invoices', {
      ...base, p_amount: 1200, p_allocations: [{ opening_balance_id: rows[0].id, amount: 1200 }], p_idempotency_key: randomUUID(),
    });
    expect(await clientBalance(owner, clientId)).toMatchObject({ opening: 3000, paid: 1200, outstanding: 1800 });

    const error = await expectDbError(rpc(owner.db, 'allocate_payment_to_invoices', {
      ...base, p_amount: 1800.01, p_allocations: [{ opening_balance_id: rows[0].id, amount: 1800.01 }], p_idempotency_key: randomUUID(),
    }));
    expect(error.detail).toBe('OVERPAYMENT');
  });
});

describe('concurrency', () => {
  it('two simultaneous ₹6,000 payments on a ₹10,000 invoice: exactly one succeeds', async () => {
    const inv = await createInvoice(owner, { clientId: await newClient(), amount: 10000 });
    const second = await sessionFor(owner.userId);
    const results = await Promise.allSettled([pay(owner, inv.transaction_id, 6000), pay(owner, inv.transaction_id, 6000, randomUUID(), second)]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason.detail).toBe('OVERPAYMENT');
    expect(await invoiceBalance(owner, inv.transaction_id)).toMatchObject({ paid: 6000, balance: 4000 });
  });

  it('ten simultaneous ₹1,500 payments on a ₹10,000 invoice never exceed the total', async () => {
    const inv = await createInvoice(owner, { clientId: await newClient(), amount: 10000 });
    const sessions = await Promise.all(Array.from({ length: 10 }, () => sessionFor(owner.userId)));
    const results = await Promise.allSettled(sessions.map((db) => pay(owner, inv.transaction_id, 1500, randomUUID(), db)));

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(6);
    expect(await invoiceBalance(owner, inv.transaction_id)).toMatchObject({ paid: 9000, balance: 1000, status: 'partial' });
  });

  it('the same submission sent twice at the same moment is stored once', async () => {
    const inv = await createInvoice(owner, { clientId: await newClient(), amount: 10000 });
    const key = randomUUID();
    const second = await sessionFor(owner.userId);
    const [a, b] = await Promise.all([pay(owner, inv.transaction_id, 3000, key), pay(owner, inv.transaction_id, 3000, key, second)]);

    expect(a.payment_id).toBe(b.payment_id);
    expect([a.duplicate, b.duplicate].sort()).toEqual([false, true]);
    expect((await invoiceBalance(owner, inv.transaction_id)).paid).toBe(3000);
  });

  it('two invoices created at once with the same number: exactly one is saved', async () => {
    const number = `RACE-${randomUUID().slice(0, 8)}`;
    const [c1, c2] = [await newClient(), await newClient()];
    const second: TestOwner = { ...owner, db: await sessionFor(owner.userId) };
    const results = await Promise.allSettled([
      createInvoice(owner, { clientId: c1, amount: 100, invoiceNumber: number }),
      createInvoice(second, { clientId: c2, amount: 100, invoiceNumber: number }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.detail).toBe('DUPLICATE_INVOICE');
  });
});

describe('voiding', () => {
  it('voiding a payment restores the invoice balance and keeps the record', async () => {
    const clientId = await newClient();
    const inv = await createInvoice(owner, { clientId, amount: 1000 });
    const payment = await pay(owner, inv.transaction_id, 400);
    await rpc(owner.db, 'void_payment', { p_payment_id: payment.payment_id, p_reason: 'Cheque bounced' });

    expect(await invoiceBalance(owner, inv.transaction_id)).toMatchObject({ paid: 0, balance: 1000, status: 'unpaid' });
    expect((await clientBalance(owner, clientId)).paid).toBe(0);
    const { rows } = await owner.db.query(`select voided_at, void_reason from public.payments where id = $1`, [payment.payment_id]);
    expect(rows[0].voided_at).not.toBeNull();
    expect(rows[0].void_reason).toBe('Cheque bounced');
    expect((await expectDbError(rpc(owner.db, 'void_payment', { p_payment_id: payment.payment_id, p_reason: 'again' }))).detail).toBe('ALREADY_VOID');
  });

  it('an invoice with payments cannot be voided until the payments are voided', async () => {
    const clientId = await newClient();
    const number = `VOID-${randomUUID().slice(0, 8)}`;
    const inv = await createInvoice(owner, { clientId, amount: 1000, initialPayment: 250, invoiceNumber: number });
    expect((await expectDbError(rpc(owner.db, 'void_transaction', { p_transaction_id: inv.transaction_id, p_reason: 'Wrong client' }))).detail).toBe('HAS_PAYMENTS');

    await rpc(owner.db, 'void_payment', { p_payment_id: inv.payment_id, p_reason: 'Wrong client' });
    await rpc(owner.db, 'void_transaction', { p_transaction_id: inv.transaction_id, p_reason: 'Wrong client' });

    expect(await invoiceBalance(owner, inv.transaction_id)).toMatchObject({ balance: 0, status: 'void' });
    expect(await clientBalance(owner, clientId)).toMatchObject({ orders: 0, purchases: 0, outstanding: 0 });
    expect((await expectDbError(pay(owner, inv.transaction_id, 10))).detail).toBe('NOT_FOUND');

    // The number of a voided invoice may be reused.
    await createInvoice(owner, { clientId, amount: 1000, invoiceNumber: number });
  });

  it('requires a reason', async () => {
    const inv = await createInvoice(owner, { clientId: await newClient(), amount: 100 });
    expect((await expectDbError(rpc(owner.db, 'void_transaction', { p_transaction_id: inv.transaction_id, p_reason: ' ' }))).detail).toBe('VALIDATION');
  });
});
