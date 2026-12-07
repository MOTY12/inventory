import { Module } from "@nestjs/common";
import { AuthModule } from "../identity/auth.module";
import { OrganizationContextGuard } from "../organizations/organization-context.guard";
import { RoleCapabilityGuard } from "../organizations/access-policy";
import { InventoryModule } from "../inventory/inventory.module";
import { CustomersController } from "./customers.controller";
import { CustomersService } from "./customers.service";
import { SalesOrdersController } from "./sales-orders.controller";
import { SalesOrdersService } from "./sales-orders.service";
import {
  CustomerFinancialController,
  CustomerPaymentsController,
  InvoicesController,
  TaxRatesController,
} from "./invoices.controller";
import { InvoicesService } from "./invoices.service";
import { SalesOrderExportsController } from "./sales-order-exports.controller";
import { SalesOrderExportsService } from "./sales-order-exports.service";
import { SalesOrderExportProcessor } from "./sales-order-export.processor";
import { ReportExportStorage } from "../reporting/report-export-storage";

@Module({
  imports: [AuthModule, InventoryModule],
  controllers: [
    CustomersController,
    SalesOrdersController,
    SalesOrderExportsController,
    InvoicesController,
    CustomerPaymentsController,
    TaxRatesController,
    CustomerFinancialController,
  ],
  providers: [
    CustomersService,
    SalesOrdersService,
    SalesOrderExportsService,
    SalesOrderExportProcessor,
    ReportExportStorage,
    InvoicesService,
    OrganizationContextGuard,
    RoleCapabilityGuard,
  ],
})
export class SalesModule {}
