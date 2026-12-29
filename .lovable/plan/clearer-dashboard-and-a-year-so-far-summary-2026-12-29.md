# Clearer dashboard and a "year so far" summary

## Goal

Make it obvious, at a glance, where the money went and what changed, and add a year summary that tells the story of the year so far. No data, categories or rules change; this is only about how existing movements are shown.

## What exists today

The Dashboard shows seven totals (income, expenses, investments, balance and three rates), a monthly bar chart of the three groups and a flow chart. It does not rank expense categories or say what changed. The data is rich enough to do both: movements from 2021 to today, 13 expense categories with 64 subcategories, and events on part of the expenses.

## Part 1 — Dashboard, reorganised around three questions

The period selector and the comparison with the previous year stay as they are. The page is rearranged top to bottom:

```text
[ Period selector ]
1. How am I doing?      Income · Expenses · Investments · Balance
                        (rates shown smaller, on one line)
2. Where did it go?     Expense categories, largest first
3. What changed?        Biggest rises and falls vs last year
4. Over time            Month-by-month chart
5. Money flow           Existing flow chart (unchanged)
```

1. **How am I doing?** The four main totals stay as cards; the three rates become a compact secondary row so they stop competing for attention.
2. **Where did it go?** A ranked list of expense categories, largest first. Each line shows the name, a horizontal bar, the amount, its share of all expenses and the change against the same period last year. Clicking a category opens its subcategories in the same format, and a link takes you to the movements behind it. A sentence above the list states the headline, for example "3 categorias representam 62% das despesas".
3. **What changed?** Two short lists: the categories and subcategories that grew the most and the ones that shrank the most compared with the same period last year, in euros and percent.
4. **Over time.** The monthly chart gets a switch: the current view (income, expenses, investments) or expenses split by the five largest categories plus "Outras", so a spike in a month can be traced to a category.
5. **Money flow.** The existing flow chart stays at the bottom.

## Part 2 — New page "Resumo do Ano"

A new page in the menu, also reachable from a button on the Dashboard, with a year selector (defaults to the current year, works for any year since 2021). It reads like a story, one section per screen-height card, scrolled top to bottom:

1. **O ano em números** — income, expenses, investments, what was left over and the savings rate, with one sentence comparing to the previous year.
2. **Para onde foi o dinheiro** — top five expense categories with their share, and the single subcategory that weighed the most.
3. **O que subiu e o que desceu** — the three biggest rises and falls against the previous year.
4. **Os meses** — most expensive and cheapest month, the monthly average, and a small month-by-month strip.
5. **Momentos** — the largest single expenses of the year and the events that cost the most.
6. **Poupança e investimento** — how much was invested and saved, and the best month for it.
7. **Em perspetiva** — this year beside every earlier year, for expenses, income and savings rate.

For the current year everything is "so far": the comparison with the previous year is cut at the date of the latest movement, as the rest of the app already does, and the page says which date that is.

## Rules kept

- Portuguese (PT-PT) texts, euros, dates as DD/MM/AAAA.
- Current visual style; bars and tables, no donut charts.
- "Esconder valores" hides every amount and chart on both pages.
- Explanations on hover for anything that is calculated.
- Works on phone and desktop; wide content scrolls inside the page.
- The shared profile switch (partner view) applies to both pages.
- Monthly averages use months that have movements.

## Assumptions to confirm

- The current Dashboard is improved in place rather than replaced by a second dashboard.
- The year summary is a page inside the app, not an image or file to share.
- Rankings count all expenses, including those tagged with an event.

## Technical details

- New pure module `src/lib/insights.ts`: category and subcategory ranking with shares, period-over-period movers, monthly split by top categories, year highlights (extreme months, largest movements, event totals, multi-year series). Covered by tests in `src/test/insights.test.ts` for ranking order, shares summing to 100%, the comparison cut-off date and the active-months average.
- Data loading keeps `fetchAllRows` ordered by id, selecting only the columns needed (date, amount, macro_group, category_id, subcategory_id, event_label, notes) instead of `*`. The year summary loads the selected and previous year in detail and the other years as totals.
- New components under `src/components/finance/`: `CategoryBreakdown`, `MoversList`, `MonthlyChart` (with the switch) and the summary sections; `Dashboard.tsx` composes them. New page `src/pages/ResumoAnoPage.tsx` at `/resumo-ano`, added to the sidebar.
- The link from a category to its movements uses URL filters on the Movimentos page; if that page does not read category from the URL yet, that reading is added without changing its other behaviour.
- Amounts carry the `financial-value` class and charts stay inside Recharts wrappers so the privacy blur applies. Colours come from the existing tokens (`--income`, `--expense`, `--investment`).
- No database changes.

## Optional ideas

- A share-as-image version of the year summary.
- Comparing expenses with the budgets already defined.
