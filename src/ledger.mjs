import { IdempotencyConflictError, ValidationError } from "./errors.mjs";

const ALLOWED_CURRENCIES = new Set(["USD", "EUR", "GBP"]);

function normalizeIdempotencyKey(value) {
  if (value === undefined || value === null) return undefined;
  const key = typeof value === "string" ? value.trim() : "";
  if (!key) throw new ValidationError("idempotencyKey must be a non-empty string");
  return key;
}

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

    const idempotencyKey = normalizeIdempotencyKey(input?.idempotencyKey);
    if (idempotencyKey === undefined) {
      return this.store.insertInvoice({
        tenantId,
        customerEmail,
        amountCents,
        currency,
      });
    }

    const { invoice, created } = await this.store.insertInvoiceIdempotent({
      tenantId,
      customerEmail,
      amountCents,
      currency,
      idempotencyKey,
    });
    if (!created && (invoice.amountCents !== amountCents || invoice.currency !== currency)) {
      throw new IdempotencyConflictError(
        `idempotencyKey "${idempotencyKey}" was already used with a different amountCents or currency`,
      );
    }
    return invoice;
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
