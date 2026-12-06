import { csvNumber, csvText, serializeCsvRow } from "../reporting/report-csv";

export const salesOrderExportHeaders = [
  "Order ID",
  "Order Number",
  "Customer ID",
  "Customer Name",
  "Warehouse ID",
  "Warehouse Name",
  "Order Status",
  "Order Date",
  "Currency",
  "Subtotal",
  "Total",
  "Created At",
  "Updated At",
] as const;

export function serializeSalesOrderExportRow(order: {
  id: string;
  number: string;
  status: string;
  orderDate: Date;
  currency: string;
  subtotal: { toFixed(scale: number): string };
  total: { toFixed(scale: number): string };
  createdAt: Date;
  updatedAt: Date;
  customer: { id: string; name: string };
  warehouse: { id: string; name: string };
}): string {
  const text = (value: string) => csvText(value);
  const date = (value: Date) => csvText(value.toISOString());
  return serializeCsvRow([
    text(order.id),
    text(order.number),
    text(order.customer.id),
    text(order.customer.name),
    text(order.warehouse.id),
    text(order.warehouse.name),
    text(order.status),
    text(order.orderDate.toISOString().slice(0, 10)),
    text(order.currency),
    csvNumber(order.subtotal.toFixed(4)),
    csvNumber(order.total.toFixed(4)),
    date(order.createdAt),
    date(order.updatedAt),
  ]);
}

export function salesOrderExportHeaderRow(): string {
  return serializeCsvRow(salesOrderExportHeaders.map(csvText));
}
