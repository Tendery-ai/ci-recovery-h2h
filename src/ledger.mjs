import { ValidationError } from "./errors.mjs";

const ALLOWED_CURRENCIES = new Set(["USD", "EUR", "GBP"]);

export class InvoiceLedger {
  constructor(store) {
    this.store = store;
  }

  async createInvoice(input) {
    const tenantId = typeof input?.tenantId === "string" ? input.tenantId.trim() : "";
    const customerEmail =
      typeof input?.customerEmail === "string" ? input.customerEmail.trim() : "";
    const amountCents = input?.amountCents;
    const currency =
      typeof input?.currency === "string" ? input.currency.trim().toUpperCase() : "";

    const rawKey = input?.idempotencyKey;
    let idempotencyKey = null;
    if (rawKey !== undefined && rawKey !== null) {
      idempotencyKey = typeof rawKey === "string" ? rawKey.trim() : "";
      if (!idempotencyKey) {
        throw new ValidationError("idempotencyKey must be a non-blank string");
      }
    }

    if (!tenantId) throw new ValidationError("tenantId is required");
    if (!customerEmail || !customerEmail.includes("@")) {
      throw new ValidationError("valid customerEmail is required");
    }
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new ValidationError("amountCents must be a positive integer");
    }
    if (!ALLOWED_CURRENCIES.has(currency)) {
      throw new ValidationError(`unsupported currency: ${currency}`);
    }

    return this.store.insertInvoice({
      tenantId,
      customerEmail,
      amountCents,
      currency,
      idempotencyKey,
    });
  }

  async listInvoices({ tenantId, status } = {}) {
    const cleanTenant = typeof tenantId === "string" ? tenantId.trim() : "";
    if (!cleanTenant) throw new ValidationError("tenantId is required");
    return this.store.listInvoices({ tenantId: cleanTenant, status });
  }

  async getTenantTotals({ tenantId } = {}) {
    const cleanTenant = typeof tenantId === "string" ? tenantId.trim() : "";
    if (!cleanTenant) throw new ValidationError("tenantId is required");
    return this.store.getTenantTotals({ tenantId: cleanTenant });
  }
}
