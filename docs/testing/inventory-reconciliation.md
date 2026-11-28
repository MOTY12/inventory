# Inventory lifecycle reconciliation

The run-scoped inventory acceptance uses exact decimal strings at the API and PostgreSQL boundary and `BigInt` scaled units in `scripts/qa/inventory-reconciliation.mjs`. Quantities are checked at six decimal places and costs at four; JavaScript floating point and numeric coercion are rejected.

For the controlled fixture, expected persisted results are:

- Receipts: 100 units at ₦5,000; transfer out and in: 30 units each; fulfilled: 20 units.
- Source on-hand: 70; destination on-hand: 10; total: 80.
- Weighted average cost: ₦5,000; COGS: ₦100,000; remaining inventory value: ₦400,000.

The acceptance compares immutable movement totals against persisted warehouse balances. A successful build or the pure arithmetic regression test does not establish database or lifecycle acceptance. Transfer costing is asserted against actual movement and balance values; this test does not set or change the product's accounting policy.

Run the local regression checks with `npm run qa:test`. Run database reconciliation only through the approved `operational-browser` scenario after preflight is READY.
