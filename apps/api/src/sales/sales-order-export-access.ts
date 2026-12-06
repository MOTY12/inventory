import {
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from "../generated/prisma/enums";
import { roleHasCapability } from "../organizations/access-policy";
import type { OrganizationContext } from "../organizations/organization-context.guard";
import { PrismaService } from "../database/prisma.service";

export function salesExportScope(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

export async function authorizedSalesWarehouses(
  prisma: PrismaService,
  context: OrganizationContext,
) {
  if (
    context.role === MembershipRole.OWNER ||
    context.role === MembershipRole.ADMIN
  ) {
    const rows = await prisma.warehouse.findMany({
      where: { organizationId: context.organizationId, status: "ACTIVE" },
      select: { id: true },
    });
    return rows.map(({ id }) => id).sort();
  }
  const grants = await prisma.membershipWarehouseGrant.findMany({
    where: {
      organizationId: context.organizationId,
      userId: context.userId,
      warehouse: { status: "ACTIVE" },
    },
    select: { warehouseId: true },
  });
  return grants.map(({ warehouseId }) => warehouseId).sort();
}

export async function activeSalesRequester(
  prisma: PrismaService,
  organizationId: string,
  userId: string,
) {
  const membership = await prisma.membership.findFirst({
    where: {
      organizationId,
      userId,
      status: MembershipStatus.ACTIVE,
      user: { status: UserStatus.ACTIVE },
    },
    select: { id: true, role: true },
  });
  if (!membership || !roleHasCapability(membership.role, "sales:read"))
    return null;
  return {
    organizationId,
    userId,
    membershipId: membership.id,
    role: membership.role,
  } as OrganizationContext;
}
