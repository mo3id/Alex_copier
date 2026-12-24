import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { describeAuditRow, fieldLabel, isSensitiveField, roleLabel } from "@/lib/audit-readability";

/**
 * The change log still printed «closed At», «handover To», «variance Type»:
 * the dictionary covered some fields and the fallback printed the rest as code.
 * The default is Arabic now — a name is read word by word, and a name nobody can
 * read is left out rather than shown as Latin.
 *
 * The list below is every field name the live log actually carries (340 names,
 * 2,376 rows).
 */
const LIVE_FIELDS = ["Employee", "Items", "JobTitle", "Period", "Shift", "absenceAmount", "absentDays", "accountCode", "accountId", "accountType", "action", "actorId", "actualBalance", "address", "advance", "advanceId", "advancesAmount", "allowNegative", "allowancesAmount", "amount", "amountPaid", "annualLeaveBalance", "approvedAt", "approvedBy", "balance", "balanceAfter", "baseSalary", "basicSalary", "beneficiaryCompanyId", "billingCycle", "bonusesAmount", "bookBalance", "bookDate", "bookId", "brand", "calculatedAt", "calculatedBy", "category", "categoryId", "city", "clientRequestId", "closedAt", "closedBy", "code", "collectedBy", "collector", "commissionRate", "company", "companyId", "companyInsuranceAmount", "companyName", "condition", "confirmedAt", "confirmedBy", "contactName", "contactPerson", "contract", "contractId", "contractNumber", "contractType", "costPerCopy", "createdAt", "createdBy", "createdByUser", "creditLimit", "creditUsed", "currency", "currentBalance", "currentOwner", "currentOwnerId", "currentStatus", "customer", "customerId", "customerLocationId", "customerPaymentId", "customerRating", "customerType", "customers", "date", "daysCount", "deleteReason", "deletedAt", "deletedBy", "deliveryBlack", "deliveryColor", "departmentId", "description", "details", "direction", "disbursedAt", "disbursedBy", "disbursementJournalEntryId", "disbursementMethod", "discount", "discountAmount", "discountType", "discountValue", "displayPassword", "distributions", "docNumber", "documentType", "earlyTerminationFee", "editedAt", "editedBy", "egsCode", "email", "emergencyLeaveBalance", "employee", "employeeCount", "employeeId", "employeeInsuranceAmount", "employeePaymentKind", "employmentType", "endDate", "engineer", "engineerId", "entityId", "entityType", "entries", "entryId", "entryNumber", "expenseCategory", "expenseCategoryId", "expenseId", "failuresInWindow", "financialValue", "fingerprintId", "flag", "fullName", "fullNameAr", "governorate", "gpsLat", "gpsLng", "grossSalary", "gs1Code", "handoverAmount", "handoverNote", "handoverTo", "hintAr", "hintEn", "hireDate", "history", "id", "installments", "investedAmount", "investor", "investorId", "invoiceNumber", "invoices", "isActive", "isColor", "isDefault", "isDeleted", "isPrinter", "isTaxInvoice", "isTradeIn", "isVerified", "items", "jobTitleId", "journalEntryId", "kind", "lastNumber", "lastPaymentDate", "lateAmount", "lateDays", "ledgers", "loan", "loanId", "loansAmount", "location", "locationId", "locations", "lockedAt", "lockedBy", "machine", "machineId", "machines", "manufacturer", "messageAr", "messageEn", "meterReadings", "minStock", "model", "month", "monthlyProfit", "movementType", "name", "nationalId", "netSalary", "newValues", "note", "notes", "oldValues", "openedBy", "openingBalance", "orderDate", "orderNumber", "orderType", "overtimeAmount", "overtimeHours", "ownershipPct", "paidAmount", "paidBy", "paperSize", "partyType", "passwordHash", "path", "payer", "paymentDate", "paymentMethod", "paymentStatus", "paymentTerms", "paymentTreasuryId", "payrollRunId", "penaltiesAmount", "periodId", "phone", "postedAt", "postedBy", "priceTier", "pricingTiers", "priority", "problems", "product", "productId", "productType", "purchaseDate", "purchaseOrderId", "purchaseOrderItemId", "purchasePrice", "quantity", "ratingNotes", "reason", "receiptUrl", "refId", "referenceId", "referenceType", "refusalReason", "rejectReason", "remainingDebt", "requestId", "requestNumber", "resolutionNote", "resolvedAt", "retailPrice", "returnNumber", "returnTransactionId", "returns", "revealedUserId", "revenueType", "reversedEntryId", "reversedEntryNumber", "reversedTransactionId", "reversesMovementId", "reversesTransactionId", "role", "roleId", "saleDate", "salePrice", "salesOrderId", "salesOrderItemId", "scopeKey", "secondRefId", "serialNumber", "settlementId", "settlementNumber", "shiftId", "shippingCost", "shippingTreasuryId", "sickLeaveBalance", "sku", "startDate", "statementToken", "statementTokenCreatedAt", "statementTokenExpiresAt", "status", "stockRows", "supplier", "supplierId", "supplierPaymentId", "suppliers", "taxAmount", "taxNumber", "taxRate", "tokenVersion", "total", "totalAbsenceDeductions", "totalAdvances", "totalAllowances", "totalBasic", "totalBonuses", "totalCompanyInsurance", "totalDebt", "totalDeductions", "totalEarnings", "totalEmployeeInsurance", "totalGross", "totalLateDeductions", "totalLoanInstallments", "totalNet", "totalOvertime", "totalPaid", "totalPenalties", "totalTax", "tradeInItems", "tradeInProductId", "tradeInTotal", "tradeInValue", "tradeRegister", "transactionDate", "transactionId", "transactionType", "transferGroupId", "transportAllowance", "treasuries", "treasury", "treasuryAccountId", "treasuryId", "type", "unitCost", "unitPrice", "updatedAt", "userId", "userPhone", "value", "variance", "varianceNote", "varianceType", "verifiedBy", "visitLimit", "visits", "voucherNumber", "voucherType", "warehouse", "warehouseId", "whatsapp", "wholesalePrice", "workedDays", "workshopBookId", "year"];

const latin = /[A-Za-z]/;

describe("أسماء الحقول في سجل التغييرات", () => {
  it("كل حقل حقيقي في السجل بيطلع عربي أو بيتشال — ولا واحد بلاتيني", () => {
    const offenders: string[] = [];
    for (const field of LIVE_FIELDS) {
      if (isSensitiveField(field)) continue;
      const label = fieldLabel(field, "ar");
      if (latin.test(label)) offenders.push(`${field} → ${label}`);
    }
    expect(offenders).toEqual([]);
  });

  it("الحقول اللي الجولة شافتها خام", () => {
    expect(fieldLabel("closedAt", "ar")).toBe("تاريخ الإغلاق");
    expect(fieldLabel("closedBy", "ar")).toBe("أغلقه");
    expect(fieldLabel("handoverTo", "ar")).toBe("تسليم إلى");
    expect(fieldLabel("varianceType", "ar")).toBe("نوع الفرق");
    expect(fieldLabel("paymentDate", "ar")).toBe("تاريخ الدفع");
    expect(fieldLabel("unitCost", "ar")).toBe("تكلفة الوحدة");
    expect(fieldLabel("jobTitle", "ar")).toBe("المسمى الوظيفي");
    expect(fieldLabel("fullName", "ar")).toBe("الاسم الكامل");
    expect(fieldLabel("refusalReason", "ar")).toBe("سبب الرفض");
  });

  it("اسم مركّب ما بيتكتبش كود", () => {
    const label = fieldLabel("somethingNobodyNamed", "ar");
    expect(latin.test(label)).toBe(false);
  });

  it("الدور بيترجم ومستخدم محذوف بيبان محذوف", () => {
    expect(roleLabel("COMPANY_MANAGER", "ar")).toBe("مدير شركة");
    expect(roleLabel("GENERAL_MANAGER", "ar")).toBe("المدير العام");
    expect(roleLabel("ACCOUNTANT", "ar")).toBe("محاسب");
    expect(roleLabel("WHATEVER_ROLE", "ar")).toBe("");
  });

  it("صف فيه حقول مركّبة بيتكتب عربي", () => {
    const changes = describeAuditRow(
      {
        action: "UPDATE",
        before: { closedBy: "حاتم", varianceType: "SHORTAGE", handoverTo: "ناصر", unitCost: 10, passwordHash: "x" },
        after: { closedBy: "عمرو", varianceType: "OVERAGE", handoverTo: "كريم", unitCost: 12, passwordHash: "y" },
      },
      { locale: "ar" },
    );
    expect(changes.length).toBe(4);
    for (const change of changes) {
      expect(latin.test(change.label), change.label).toBe(false);
      expect(latin.test(change.from), change.from).toBe(false);
      expect(latin.test(change.to), change.to).toBe(false);
    }
  });

  it("السيرفر مش بيبعت الـsnapshots الخام للبراوزر", () => {
    const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/audit-log/route.ts"), "utf8");
    expect(route).toContain("const { before: _before, after: _after, ...rest } = row;");
    expect(route).toContain("...rest,");
    // The sentence list is built on the server from the row it still holds.
    expect(route).toContain("describeAuditRow(row as never");
  });
});
