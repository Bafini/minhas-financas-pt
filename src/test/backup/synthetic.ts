/** Synthetic financial data for the isolated test database. Never used against a live database. */
import type { TestDb } from './pgHarness';

const uuid = () => crypto.randomUUID();
const BANKS = ['cgd', 'revolut', 'wizink'] as const;

export interface Seeded { userId: string; categories: string[]; subcategories: string[]; transactions: number }

/** Deterministic pseudo-random numbers so that failures can be reproduced. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

export async function seedAccount(db: TestDb, userId: string, txCount: number, seed = 1): Promise<Seeded> {
  const r = rng(seed);
  const q = (sql: string, params: unknown[] = []) => db.admin(sql, params);
  const cats: { id: string; group: string }[] = [];
  const subs: { id: string; cat: string }[] = [];
  const names = [['Casa', 'Despesas'], ['Saúde & Bem-estar', 'Despesas'], ['Férias “Açores”', 'Despesas'],
    ['Rendimentos', 'Rendimentos'], ['Investimentos', 'Investimentos'], ['Antiga (inativa)', 'Despesas']];
  for (let i = 0; i < names.length; i++) {
    const id = uuid();
    cats.push({ id, group: names[i][1] });
    await q(`insert into categories (id, user_id, name, group_type, is_active, sort_order, created_at)
             values ($1,$2,$3,$4::macro_group,$5,$6,$7)`,
      [id, userId, names[i][0], names[i][1], i !== 5, i, `2021-0${i + 1}-15T10:00:00.123456+00:00`]);
    for (const sn of ['Água', 'Crédito à habitação', 'Çã õ ü € 日本 😀']) {
      const sid = uuid();
      subs.push({ id: sid, cat: id });
      await q(`insert into subcategories (id, category_id, user_id, name, is_active, sort_order) values ($1,$2,$3,$4,$5,$6)`,
        [sid, id, userId, sn, i !== 5, subs.length]);
    }
  }
  await q(`insert into event_labels (user_id, name, description, color, is_active) values
           ($1,'Férias 2024','Viagem aos Açores','#ff8800',true), ($1,'Obras','Cozinha',null,false)`, [userId]);

  const recurring: string[] = [];
  for (let i = 0; i < 3; i++) {
    const id = uuid(); recurring.push(id);
    await q(`insert into recurring_rules (id, user_id, name, amount, frequency, start_date, end_date, category_id, subcategory_id, macro_group, notes, is_active, day_of_period)
             values ($1,$2,$3,$4,$5::frequency_type,$6,$7,$8,$9,$10::macro_group,$11,$12,$13)`,
      [id, userId, `Recorrência ${i}`, (10.5 + i).toFixed(2), ['monthly', 'weekly', 'yearly'][i], '2022-01-01', i === 2 ? '2023-12-31' : null,
        cats[0].id, subs[0].id, 'Despesas', i === 1 ? null : 'nota', i !== 2, i + 1]);
  }
  const cards: string[] = [];
  for (let i = 0; i < 2; i++) {
    const id = uuid(); cards.push(id);
    await q(`insert into fuel_cards (id, user_id, card_name, monthly_limit, income_subcategory_id, effective_from, effective_to, is_active, card_type, limit_type)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [id, userId, `Cartão ${i}`, i === 0 ? '150.00' : '75.125', subs[9].id, '2023-01-01', i === 1 ? '2024-06-30' : null, i === 0, i === 0 ? 'combustivel' : 'oferta', i === 0 ? 'monthly' : 'one_time']);
    await q(`insert into card_expense_subcategories (card_id, subcategory_id, user_id) values ($1,$2,$3), ($1,$4,$3)`,
      [id, subs[0].id, userId, subs[1].id]);
  }
  const rules: string[] = [];
  for (let i = 0; i < 12; i++) {
    const id = uuid(); rules.push(id);
    const bank = i < 3 ? 'all' : BANKS[i % 3];
    await q(`insert into import_rules (id, user_id, bank_source, rule_type, match_field, match_pattern, category_id, subcategory_id, macro_group, priority, auto_learned, is_active, hit_count, last_used_at, recurring_rule_id, name, conditions, account_ref)
             values ($1,$2,$3,'categorize','description',$4,$5,$6,'Despesas'::macro_group,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15)`,
      [id, userId, bank, `PADRÃO ${i}`, cats[i % 3].id, subs[(i % 3) * 3].id, 100 + (i % 3) * 50, i % 2 === 0, i !== 11, i * 3,
        i % 4 === 0 ? null : '2025-03-01T08:00:00+00:00', i === 5 ? recurring[0] : null, i < 3 ? `Regra global ${i}` : null,
        JSON.stringify({ match: i % 2 ? 'any' : 'all', items: [{ field: 'description', op: 'contains', value: `padrão "${i}" \\ ç` }, { field: 'amount', op: 'between', value: '1.50', value2: '99.90' }] }),
        i === 7 ? 'PT50 0000 1234' : null]);
  }
  await q(`insert into budgets (user_id, category_id, subcategory_id, amount, month, year) values
           ($1,$2,null,'500.00',1,2025), ($1,$2,$3,'120.55',2,2025)`, [userId, cats[0].id, subs[0].id]);
  await q(`insert into saved_filters (user_id, name, filter_config) values ($1,'Casa este ano',$2::jsonb)`,
    [userId, JSON.stringify({ category: cats[0].id, subs: [subs[0].id, subs[1].id], year: 2025, ratio: 1.5, note: 'não é um id' })]);

  const imports: string[] = [];
  for (const b of BANKS) {
    const id = uuid(); imports.push(id);
    await q(`insert into imports (id, user_id, filename, total_rows, imported_rows, duplicate_rows, error_rows, status, bank_source)
             values ($1,$2,$3,10,8,1,1,'completed',$4)`, [id, userId, `extrato-${b}-março.csv`, b]);
    await q(`insert into import_rows (import_id, user_id, row_number, raw_data, status, error_message, is_duplicate)
             values ($1,$2,1,$3::jsonb,'imported',null,false), ($1,$2,2,$4::jsonb,'error','Data inválida',true)`,
      [id, userId, JSON.stringify({ Data: '01/03/2025', Descrição: 'COMPRA CAFÉ', Valor: -3.5 }), JSON.stringify({ linha: ['a', 'b', null] })]);
    await q(`insert into bank_update_dates (user_id, bank_source, last_date) values ($1,$2,'2025-03-31')`, [userId, b]);
  }
  await q(`update profiles set display_name = 'Utilizador de Teste Ção', currency = 'EUR', locale = 'pt-PT', date_format = 'DD/MM/YYYY',
           categorization_engine = 'unified', movements_updated_until = '2025-03-31' where user_id = $1`, [userId]);

  // Movements in batches: several years, three groups, banks, negatives, flags, links and one cycle.
  const ids = Array.from({ length: txCount }, uuid);
  const BATCH = 500;
  for (let start = 0; start < txCount; start += BATCH) {
    const rows: unknown[][] = [];
    for (let i = start; i < Math.min(txCount, start + BATCH); i++) {
      const year = 2021 + (i % 5), month = 1 + Math.floor(r() * 12), day = 1 + Math.floor(r() * 28);
      const ci = i % 10 === 0 ? 3 : i % 17 === 0 ? 4 : i % 3;
      const cents = Math.floor(r() * 250000) + 1;
      const amount = (i % 53 === 0 ? -1 : 1) * cents / 100;
      const bank = i % 4 === 0 ? null : BANKS[i % 3];
      // linked: i -> i+1 for some, and a two-row cycle at the very start
      const linked = txCount >= 2 && i === 0 ? ids[1] : txCount >= 2 && i === 1 ? ids[0] : i % 97 === 5 && i + 1 < txCount ? ids[i + 1] : null;
      rows.push([
        ids[i], userId, `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        i % 29 === 0 ? null : cats[ci].id, i % 29 === 0 ? null : subs[ci * 3 + (i % 3)].id, amount.toFixed(2),
        i % 7 === 0 ? null : `Nota ${i} — café & pão “especial”`, cats[ci].group, bank ? imports[i % 3] : null,
        i % 41 === 0, i % 13 === 0, i % 13 === 0 ? recurring[i % 3] : null, i % 23 === 0 ? 'Férias 2024' : null,
        i % 37 === 0, i % 31 === 0, i % 19 === 0 ? cards[i % 2] : null, linked, i % 19 === 0,
        bank, bank ? `REF-${i}` : null, bank ? `COMPRA ${i} AÇÚCAR` : null, bank ? `compra ${i} acucar` : null,
        i % 5 === 0 ? 'Comerciante Ç' : null, bank ? '2025-01-02' : null, bank ? '2025-01-03' : null,
        i % 11 === 0 ? 'USD' : 'EUR', cats[ci].group === 'Rendimentos' ? 'credit' : 'debit', bank ? 'card' : null,
        i % 6 === 0 ? 'PT50 0000 1234' : null, bank ? 'statement_import' : 'manual',
        i % 29 === 0 ? null : i % 2 ? 'rule' : 'manual', i % 29 !== 0 && i % 2 ? rules[i % rules.length] : null,
        i % 29 === 0 ? null : '2024-05-05T12:00:00.5+00:00',
        `2022-02-02T02:02:02.${String(i % 1000000).padStart(6, '0')}+00:00`, '2023-03-03T03:03:03+00:00',
      ]);
    }
    await q(`insert into transactions (id, user_id, date, category_id, subcategory_id, amount, notes, macro_group, import_id,
               is_duplicate, is_recurring, recurring_rule_id, event_label, is_extraordinary, exclude_from_kpis, fuel_card_id,
               linked_transaction_id, auto_generated, bank_source, external_ref, original_description, normalized_description,
               counterparty, booking_date, value_date, currency, direction, transaction_type, account_ref, ingestion_source,
               categorization_method, categorized_by_rule_id, categorized_at, created_at, updated_at)
             select (x->>0)::uuid, (x->>1)::uuid, (x->>2)::date, (x->>3)::uuid, (x->>4)::uuid, (x->>5)::numeric, x->>6,
               (x->>7)::macro_group, (x->>8)::uuid, (x->>9)::boolean, (x->>10)::boolean, (x->>11)::uuid, x->>12,
               (x->>13)::boolean, (x->>14)::boolean, (x->>15)::uuid, (x->>16)::uuid, (x->>17)::boolean, x->>18, x->>19, x->>20,
               x->>21, x->>22, (x->>23)::date, (x->>24)::date, x->>25, x->>26, x->>27, x->>28, x->>29, x->>30, (x->>31)::uuid,
               (x->>32)::timestamptz, (x->>33)::timestamptz, (x->>34)::timestamptz
             from jsonb_array_elements($1::jsonb) x`, [JSON.stringify(rows)]);
  }
  return { userId, categories: cats.map(c => c.id), subcategories: subs.map(s => s.id), transactions: txCount };
}

/** What the app does on a new account's first load (src/lib/seeds.ts). */
export async function seedDefaultCategories(db: TestDb, userId: string, seeds: { name: string; group_type: string; subcategories: string[] }[]) {
  for (const c of seeds) {
    const [row] = await db.admin(`insert into categories (user_id, name, group_type) values ($1,$2,$3::macro_group) returning id`, [userId, c.name, c.group_type]);
    for (let i = 0; i < c.subcategories.length; i++) {
      await db.admin(`insert into subcategories (category_id, user_id, name, sort_order) values ($1,$2,$3,$4)`, [row.id, userId, c.subcategories[i], i]);
    }
  }
}
