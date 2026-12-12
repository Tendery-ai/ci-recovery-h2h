import { IdempotencyConflictError, ValidationError } from "./errors.mjs";

const ALLOWED_CURRENCIES = new Set(["USD", "EUR", "GBP"]);
const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

function parseIdempotencyKey(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.trim() === "") {
    throw new ValidationError("idempotencyKey must be a non-empty string");
  }
  if (value.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new ValidationError(
      `idempotencyKey must be at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters`,
    );
  }
  return value;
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
    const idempotencyKey = parseIdempotencyKey(input?.idempotencyKey);

    const invoice = { tenantId, customerEmail, amountCents, currency };
    if (idempotencyKey === null) {
      return this.store.insertInvoice(invoice);
    }

    // Atomic in the store: concurrent retries with the same key get one row.
    const { invoice: stored, created } = await this.store.insertInvoiceIdempotent({
      ...invoice,
      idempotencyKey,
    });
    if (
      !created &&
      (stored.amountCents !== amountCents || stored.currency !== currency)
    ) {
      throw new IdempotencyConflictError(
        "idempotencyKey was already used for this tenant with a different amountCents or currency",
      );
    }
    return stored;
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
