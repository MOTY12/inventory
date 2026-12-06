-- Read-only inventory consistency diagnostics for one organization.
-- Invoke with psql -v organization_id=<UUID> -f scripts/inventory/reconcile-diagnostics.sql.
-- Use the intended DB schema/search_path. No customer or credential fields are selected.
\if :{?organization_id}
\else
  \echo 'Required: pass -v organization_id=<UUID>'
  \quit 2
\endif

BEGIN TRANSACTION READ ONLY;

-- Projection checks: on-hand against immutable ledger, reserved against remaining
-- reservation quantity, in-transit against dispatched less accepted quantities.
WITH ledger AS (
  SELECT organization_id, warehouse_id, product_id,
    SUM(quantity_delta) AS quantity
  FROM stock_movements
  WHERE organization_id = :'organization_id'::uuid
  GROUP BY organization_id, warehouse_id, product_id
), reservation_totals AS (
  SELECT organization_id, warehouse_id, product_id,
    SUM(quantity - fulfilled_quantity - released_quantity) AS quantity
  FROM inventory_reservations
  WHERE organization_id = :'organization_id'::uuid
  GROUP BY organization_id, warehouse_id, product_id
), dispatch_totals AS (
  SELECT d.organization_id, dl.transfer_line_id, SUM(dl.quantity) AS quantity
  FROM stock_transfer_dispatch_lines dl
  JOIN stock_transfer_dispatches d
    ON d.organization_id = dl.organization_id AND d.id = dl.dispatch_id
  WHERE d.organization_id = :'organization_id'::uuid
  GROUP BY d.organization_id, dl.transfer_line_id
), receipt_totals AS (
  SELECT r.organization_id, rl.transfer_line_id, SUM(rl.quantity) AS quantity
  FROM stock_transfer_receipt_lines rl
  JOIN stock_transfer_receipts r
    ON r.organization_id = rl.organization_id AND r.id = rl.receipt_id
  WHERE r.organization_id = :'organization_id'::uuid
  GROUP BY r.organization_id, rl.transfer_line_id
), transit_totals AS (
  SELECT t.organization_id, t.source_warehouse_id AS warehouse_id,
    tl.product_id,
    SUM(d.quantity - COALESCE(r.quantity, 0)) AS quantity
  FROM stock_transfer_lines tl
  JOIN stock_transfers t
    ON t.organization_id = tl.organization_id AND t.id = tl.transfer_id
  JOIN dispatch_totals d
    ON d.organization_id = tl.organization_id AND d.transfer_line_id = tl.id
  LEFT JOIN receipt_totals r
    ON r.organization_id = tl.organization_id AND r.transfer_line_id = tl.id
  WHERE t.organization_id = :'organization_id'::uuid
  GROUP BY t.organization_id, t.source_warehouse_id, tl.product_id
), keys AS (
  SELECT organization_id, warehouse_id, product_id FROM inventory_balances
  WHERE organization_id = :'organization_id'::uuid
  UNION
  SELECT organization_id, warehouse_id, product_id FROM stock_movements
  WHERE organization_id = :'organization_id'::uuid
  UNION
  SELECT organization_id, warehouse_id, product_id FROM inventory_reservations
  WHERE organization_id = :'organization_id'::uuid
  UNION
  SELECT organization_id, warehouse_id, product_id FROM transit_totals
), compared AS (
  SELECT k.organization_id, k.warehouse_id, k.product_id,
    COALESCE(b.on_hand, 0::numeric) AS balance_on_hand,
    COALESCE(l.quantity, 0::numeric) AS ledger_on_hand,
    COALESCE(b.reserved, 0::numeric) AS balance_reserved,
    COALESCE(r.quantity, 0::numeric) AS reservation_open,
    COALESCE(b.in_transit, 0::numeric) AS balance_in_transit,
    COALESCE(t.quantity, 0::numeric) AS transfer_in_transit
  FROM keys k
  LEFT JOIN inventory_balances b USING (organization_id, warehouse_id, product_id)
  LEFT JOIN ledger l USING (organization_id, warehouse_id, product_id)
  LEFT JOIN reservation_totals r USING (organization_id, warehouse_id, product_id)
  LEFT JOIN transit_totals t USING (organization_id, warehouse_id, product_id)
)
SELECT c.warehouse_id, c.product_id, p.sku, p.name,
  c.balance_on_hand, c.ledger_on_hand,
  c.balance_reserved, c.reservation_open,
  c.balance_in_transit, c.transfer_in_transit,
  c.balance_on_hand - c.ledger_on_hand AS on_hand_difference,
  c.balance_reserved - c.reservation_open AS reserved_difference,
  c.balance_in_transit - c.transfer_in_transit AS in_transit_difference
FROM compared c
JOIN products p ON p.organization_id = c.organization_id AND p.id = c.product_id
WHERE c.balance_on_hand <> c.ledger_on_hand
   OR c.balance_reserved <> c.reservation_open
   OR c.balance_in_transit <> c.transfer_in_transit
   OR c.balance_on_hand < 0
   OR c.balance_reserved < 0
   OR c.balance_on_hand < c.balance_reserved
   OR c.balance_in_transit < 0
ORDER BY p.sku, c.warehouse_id;

-- Posted document/source links: each listed row indicates a missing or mismatched
-- ledger association; foreign keys normally prevent dangling non-null movement IDs.
SELECT 'goods_receipt_line_without_movement' AS issue,
  grl.organization_id, grl.id AS source_line_id, grl.receipt_id AS document_id
FROM goods_receipt_lines grl
JOIN purchase_order_lines pol
  ON pol.organization_id = grl.organization_id AND pol.id = grl.purchase_order_line_id
JOIN products p
  ON p.organization_id = pol.organization_id AND p.id = pol.product_id
WHERE grl.organization_id = :'organization_id'::uuid
  AND p.track_inventory = true
  AND grl.stock_movement_id IS NULL
UNION ALL
SELECT 'adjustment_posted_without_movement', a.organization_id, a.id, a.id
FROM stock_adjustments a
WHERE a.organization_id = :'organization_id'::uuid
  AND a.status = 'POSTED'
  AND a.posted_movement_id IS NULL
UNION ALL
SELECT 'adjustment_movement_link_mismatch', a.organization_id, a.id, a.id
FROM stock_adjustments a
LEFT JOIN stock_movements m
  ON m.organization_id = a.organization_id AND m.id = a.posted_movement_id
WHERE a.organization_id = :'organization_id'::uuid
  AND a.status = 'POSTED'
  AND (m.id IS NULL OR m.warehouse_id <> a.warehouse_id OR m.product_id <> a.product_id)
UNION ALL
SELECT 'sales_fulfillment_line_without_movement', f.organization_id, f.id, f.fulfillment_id
FROM sales_fulfillment_lines f
LEFT JOIN stock_movements m
  ON m.organization_id = f.organization_id AND m.id = f.movement_id
WHERE f.organization_id = :'organization_id'::uuid
  AND (m.id IS NULL OR m.movement_type <> 'SALE_FULFILLMENT'
    OR m.warehouse_id <> (SELECT warehouse_id FROM sales_fulfillments sf
      WHERE sf.organization_id = f.organization_id AND sf.id = f.fulfillment_id)
    OR m.product_id <> f.product_id)
UNION ALL
SELECT 'transfer_dispatch_line_without_movement', dl.organization_id, dl.id, dl.dispatch_id
FROM stock_transfer_dispatch_lines dl
LEFT JOIN stock_movements m
  ON m.organization_id = dl.organization_id AND m.id = dl.movement_id
WHERE dl.organization_id = :'organization_id'::uuid
  AND (m.id IS NULL OR m.movement_type <> 'TRANSFER_OUT')
UNION ALL
SELECT 'transfer_receipt_line_without_movement', rl.organization_id, rl.id, rl.receipt_id
FROM stock_transfer_receipt_lines rl
LEFT JOIN stock_movements m
  ON m.organization_id = rl.organization_id AND m.id = rl.movement_id
WHERE rl.organization_id = :'organization_id'::uuid
  AND (m.id IS NULL OR m.movement_type <> 'TRANSFER_IN')
UNION ALL
SELECT 'reversal_link_invalid', reversal.organization_id, reversal.id, reversal.reversal_of_id
FROM stock_movements reversal
LEFT JOIN stock_movements original
  ON original.organization_id = reversal.organization_id
  AND original.id = reversal.reversal_of_id
WHERE reversal.organization_id = :'organization_id'::uuid
  AND reversal.movement_type = 'REVERSAL'
  AND (original.id IS NULL OR original.id = reversal.id
    OR original.warehouse_id <> reversal.warehouse_id
    OR original.product_id <> reversal.product_id)
UNION ALL
SELECT 'reversal_quantity_exceeds_original', original.organization_id,
  original.id, original.id
FROM stock_movements original
JOIN stock_movements reversal
  ON reversal.organization_id = original.organization_id
  AND reversal.reversal_of_id = original.id
WHERE original.organization_id = :'organization_id'::uuid
GROUP BY original.organization_id, original.id, original.quantity_delta
HAVING SUM(ABS(reversal.quantity_delta)) > ABS(original.quantity_delta)
UNION ALL
SELECT 'purchase_receipt_movement_without_source_line', m.organization_id, m.id, m.document_id
FROM stock_movements m
WHERE m.organization_id = :'organization_id'::uuid
  AND m.document_type = 'PURCHASE_RECEIPT'
  AND NOT EXISTS (
    SELECT 1 FROM goods_receipt_lines grl
    WHERE grl.organization_id = m.organization_id
      AND grl.stock_movement_id = m.id
  )
UNION ALL
SELECT 'sales_fulfillment_movement_without_source_line', m.organization_id, m.id, m.document_id
FROM stock_movements m
WHERE m.organization_id = :'organization_id'::uuid
  AND m.movement_type = 'SALE_FULFILLMENT'
  AND NOT EXISTS (
    SELECT 1 FROM sales_fulfillment_lines fl
    WHERE fl.organization_id = m.organization_id AND fl.movement_id = m.id
  )
UNION ALL
SELECT 'transfer_out_movement_without_source_line', m.organization_id, m.id, m.document_id
FROM stock_movements m
WHERE m.organization_id = :'organization_id'::uuid
  AND m.movement_type = 'TRANSFER_OUT'
  AND NOT EXISTS (
    SELECT 1 FROM stock_transfer_dispatch_lines dl
    WHERE dl.organization_id = m.organization_id AND dl.movement_id = m.id
  )
UNION ALL
SELECT 'transfer_in_movement_without_source_line', m.organization_id, m.id, m.document_id
FROM stock_movements m
WHERE m.organization_id = :'organization_id'::uuid
  AND m.movement_type = 'TRANSFER_IN'
  AND NOT EXISTS (
    SELECT 1 FROM stock_transfer_receipt_lines rl
    WHERE rl.organization_id = m.organization_id AND rl.movement_id = m.id
  )
UNION ALL
SELECT 'adjustment_movement_without_source_document', m.organization_id, m.id, m.document_id
FROM stock_movements m
WHERE m.organization_id = :'organization_id'::uuid
  AND m.movement_type = 'ADJUSTMENT'
  AND NOT EXISTS (
    SELECT 1 FROM stock_adjustments a
    WHERE a.organization_id = m.organization_id
      AND a.posted_movement_id = m.id
      AND a.status = 'POSTED'
  );

-- Reused idempotency keys should have one completed result by schema constraint;
-- report non-completed rows for operational investigation, not automatic cleanup.
SELECT organization_id, key, status, created_at
FROM idempotency_records
WHERE organization_id = :'organization_id'::uuid
  AND status <> 'COMPLETED'
ORDER BY created_at;

ROLLBACK;
