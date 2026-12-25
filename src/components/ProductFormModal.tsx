"use client";

import { useEffect, useState } from "react";
import { formatNumberAr } from "@/lib/format-number";
import { useI18n, type TFn } from "@/i18n/context";
import { apiErrorMessage } from "@/lib/api-client";
import { FormFieldError } from "@/components/FormFieldError";
import { clearFieldError, type FieldErrors } from "@/lib/contact-field-errors";
import { notifyDataChanged } from "@/lib/data-events";
import SubmitButton from "@/components/SubmitButton";
import { Save, X } from "lucide-react";
import { useConfirm } from "@/components/UIProvider";

export interface CompanyOption {
  id: string;
  name: string;
  nameAr?: string | null;
}

export interface ProductFormData {
  id?: string;
  name: string;
  productType: string;
  companyId: string;
  sku: string;
  egsCode: string;
  purchasePrice: string;
  quantity: string;
  pricingTiers: {
    legacyCustomer: string;
    newCustomer: string;
    jumlaMachines: string;
    jumlaParts: string;
    sectori: string;
    engineer: string;
  };
  description: string;
}

export const PRICE_TIER_OPTIONS = (t: TFn) => [
  { key: "legacyCustomer", label: t("ui.existingCustomer") },
  { key: "newCustomer", label: t("ui.newCustomer") },
  { key: "jumlaMachines", label: t("ui.jumlaMachinesCo") },
  { key: "jumlaParts", label: t("ui.jumlaSparePartsCo") },
  { key: "sectori", label: t("ui.sectoriCompany") },
  { key: "engineer", label: t("ui.engineer") },
] as const;

export const emptyPricingTiers = {
  legacyCustomer: "",
  newCustomer: "",
  jumlaMachines: "",
  jumlaParts: "",
  sectori: "",
  engineer: "",
};

export const emptyProductForm: ProductFormData = {
  name: "",
  productType: "SPARE_PART",
  companyId: "",
  sku: "",
  egsCode: "",
  purchasePrice: "",
  quantity: "",
  pricingTiers: { ...emptyPricingTiers },
  description: "",
};

interface ProductFormModalProps {
  open: boolean;
  onClose: () => void;
  companies: CompanyOption[];
  initialCompanyId?: string;
  editingProduct?: {
    id: string;
    name: string;
    productType: string;
    companyId: string;
    sku?: string | null;
    egsCode?: string | null;
    purchasePrice?: number | null;
    pricingTiers?: Record<string, number | null> | null;
    description?: string | null;
  } | null;
  // The response shape comes from the products API and is consumed directly by
  // each caller's own product/option list.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onSuccess: (product: any) => void;
}

/** Form values are derived once per mount; callers remount via `key` on open. */
function buildInitialForm(
  editingProduct: ProductFormModalProps["editingProduct"],
  initialCompanyId: string | undefined,
  companies: CompanyOption[]
): ProductFormData {
  if (!editingProduct) {
    return {
      ...emptyProductForm,
      companyId: initialCompanyId || (companies[0]?.id ?? ""),
      pricingTiers: { ...emptyPricingTiers },
    };
  }
  return {
    id: editingProduct.id,
    name: editingProduct.name,
    productType: editingProduct.productType,
    companyId: editingProduct.companyId,
    sku: editingProduct.sku || "",
    egsCode: editingProduct.egsCode || "",
    purchasePrice: editingProduct.purchasePrice != null ? String(editingProduct.purchasePrice) : "",
    quantity: "",
    pricingTiers: {
      legacyCustomer: editingProduct.pricingTiers?.legacyCustomer != null ? String(editingProduct.pricingTiers.legacyCustomer) : "",
      newCustomer: editingProduct.pricingTiers?.newCustomer != null ? String(editingProduct.pricingTiers.newCustomer) : "",
      jumlaMachines: editingProduct.pricingTiers?.jumlaMachines != null ? String(editingProduct.pricingTiers.jumlaMachines) : "",
      jumlaParts: editingProduct.pricingTiers?.jumlaParts != null ? String(editingProduct.pricingTiers.jumlaParts) : "",
      sectori: editingProduct.pricingTiers?.sectori != null ? String(editingProduct.pricingTiers.sectori) : "",
      engineer: editingProduct.pricingTiers?.engineer != null ? String(editingProduct.pricingTiers.engineer) : "",
    },
    description: editingProduct.description || "",
  };
}

export default function ProductFormModal({
  open,
  onClose,
  companies,
  initialCompanyId,
  editingProduct,
  onSuccess,
}: ProductFormModalProps) {
  const { t } = useI18n();
  const [form, setForm] = useState<ProductFormData>(() =>
    buildInitialForm(editingProduct, initialCompanyId, companies)
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // A refusal the route ties to one field is printed under that field.
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  // Handle escape key
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const confirmAction = useConfirm();

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    setError("");

    // An opening quantity posts an opening entry (stock against 3900), so the
    // person saving it sees the figures and says yes before anything is
    // written. Without the confirmation the screen used to post it silently.
    const isEdit = Boolean(editingProduct?.id);
    const openingQuantity = form.quantity === "" ? 0 : Number(form.quantity);
    const openingCost = form.purchasePrice === "" ? 0 : Number(form.purchasePrice);
    let confirmOpeningStock = false;
    if (!isEdit && openingQuantity > 0 && openingCost > 0) {
      const value = Math.round(openingQuantity * openingCost * 100) / 100;
      // A native window.confirm is auto-dismissed (as "no") by browsers and by
      // automation, which reads as a dead Save button. The question is drawn
      // inside the app instead, and its answer always settles.
      const approved = await confirmAction({
        title: "تأكيد الرصيد الافتتاحي",
        message:
          `الصنف هيتسجل بكمية ابتدائية ${openingQuantity} × ${openingCost} = ${formatNumberAr(value)} ج.م.\n`
          + "وهتترحّل كرصيد افتتاحي: مدين حساب المخزون ودائن «3900 أرصدة افتتاحية».\n"
          + "تحب نكمل؟",
        confirmLabel: "أيوه، كمّل",
        cancelLabel: "إلغاء",
      });
      if (!approved) return;
      confirmOpeningStock = true;
    }

    // Editing the balance on an existing item is a stock adjustment: the shelf
    // and the ledger move together, and the difference is a stock-take entry.
    let confirmStockAdjustment = false;
    if (isEdit && openingQuantity > 0 && openingCost > 0) {
      const approved = await confirmAction({
        title: "تأكيد تسوية المخزون",
        message:
          "تعديل الكمية بيسجل تسوية مخزون: الفرق بيتحسب بسعر الشراء وبيترحّل على حساب المخزون مقابل تكلفة المبيعات (فرق جرد).\n"
          + "تحب نكمل؟",
        confirmLabel: "أيوه، كمّل",
        cancelLabel: "إلغاء",
      });
      if (!approved) return;
      confirmStockAdjustment = true;
    }

    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        productType: form.productType,
        companyId: form.companyId,
        sku: form.sku.trim() || undefined,
        egsCode: form.egsCode.trim() || undefined,
        description: form.description.trim() || undefined,
        purchasePrice: form.purchasePrice === "" ? null : Number(form.purchasePrice),
        quantity: form.quantity === "" ? undefined : Number(form.quantity),
        ...(confirmOpeningStock ? { confirmOpeningStock: true } : {}),
        ...(confirmStockAdjustment ? { confirmStockAdjustment: true } : {}),
        pricingTiers: Object.fromEntries(
          PRICE_TIER_OPTIONS(t).map(({ key }) => [
            key,
            form.pricingTiers[key] === "" ? null : Number(form.pricingTiers[key]),
          ])
        ),
      };

      const url = isEdit ? `/api/products/${editingProduct!.id}` : "/api/products";
      const res = await fetch(url, {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        // The route names the code; the code names the field. The message stays
        // under that input until the value is corrected.
        const fieldByCode: Record<string, string> = {
          NAME_REQUIRED: "name",
          DUPLICATE_PRODUCT_NAME: "name",
          COMPANY_REQUIRED: "companyId",
          COMPANY_NOT_FOUND: "companyId",
          INVALID_PRODUCT_TYPE: "productType",
          INVALID_PRICE: "retailPrice",
          INVALID_MIN_STOCK: "minStock",
        };
        const field = fieldByCode[String((data as { code?: string } | null)?.code ?? "")];
        if (field) {
          setFieldErrors({ [field]: apiErrorMessage(data, t) });
          setError("");
          return;
        }
        setError(apiErrorMessage(data, t));
        return;
      }

      notifyDataChanged(["products", "inventory", "sales", "purchases"]);
      onSuccess(data);
      onClose();
    } catch {
      setError(t("common.connectionError"));
    } finally {
      setSaving(false);
    }
  };

  const title = editingProduct ? t("products.editProduct") : t("products.addProduct");

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 backdrop-blur-xs p-2 sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="w-full max-w-4xl rounded-t-2xl sm:rounded-2xl bg-white p-5 sm:p-6 shadow-2xl max-h-[92vh] overflow-y-auto sidebar-scroll transition-all"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between border-b border-slate-100 pb-4">
          <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
            aria-label={t("common.close")}
          >
            <X size={18} />
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <form noValidate onSubmit={handleSubmit} className="space-y-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            <div className="space-y-1.5">
              <label className="mb-1 block text-sm font-medium text-slate-700">
                {t("products.name")} <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => {
                  setForm({ ...form, name: e.target.value });
                  setFieldErrors((prev) => clearFieldError(prev, "name"));
                }}
                aria-invalid={Boolean(fieldErrors.name)}
                aria-describedby={fieldErrors.name ? "product-name-error" : undefined}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              />
              <FormFieldError id="product-name-error" message={fieldErrors.name} />
            </div>
            <div className="space-y-1.5">
              <label className="mb-1 block text-sm font-medium text-slate-700">
                {t("products.type")} <span className="text-red-500">*</span>
              </label>
              <select
                value={form.productType}
                onChange={(e) => setForm({ ...form, productType: e.target.value })}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              >
                <option value="SPARE_PART">{t("products.sparePart")}</option>
                <option value="MACHINE">{t("products.machine")}</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="mb-1 block text-sm font-medium text-slate-700">
                {t("warehouses.company")} <span className="text-red-500">*</span>
              </label>
              <select
                value={form.companyId}
                onChange={(e) => {
                  setForm({ ...form, companyId: e.target.value });
                  setFieldErrors((prev) => clearFieldError(prev, "companyId"));
                }}
                aria-invalid={Boolean(fieldErrors.companyId)}
                aria-describedby={fieldErrors.companyId ? "product-company-error" : undefined}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              >
                <option value="">{t("common.selectOption")}</option>
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.nameAr || company.name}
                  </option>
                ))}
              </select>
              <FormFieldError id="product-company-error" message={fieldErrors.companyId} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="SKU" className="mb-1 block text-sm font-medium text-slate-700">SKU</label>
              <input id="SKU"
                type="text"
                dir="ltr"
                value={form.sku}
                onChange={(e) => setForm({ ...form, sku: e.target.value })}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="egsCode" className="mb-1 block text-sm font-medium text-slate-700">{t("ui.egsCode")}</label>
              <input id="egsCode"
                type="text"
                dir="ltr"
                placeholder={t("ui.optional")}
                value={form.egsCode}
                onChange={(e) => setForm({ ...form, egsCode: e.target.value })}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <p className="text-[11px] text-slate-500">{t("ui.theProductCodeInThe")}</p>
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 bg-slate-50 p-4">
            <h3 className="mb-1 text-sm font-semibold text-slate-700">{t("ui.productPrices")}</h3>
            <p className="mb-3 text-[11px] leading-5 text-slate-500">
              {t("ui.eachPriceIsForA")}
            </p>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="purchasePrice" className="mb-1 block text-sm font-medium text-slate-700">{t("products.purchasePrice")}</label>
                <input id="purchasePrice"
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.purchasePrice}
                  onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="currentQuantity" className="mb-1 block text-sm font-medium text-slate-700">{t("ui.currentQuantity")}</label>
                <input id="currentQuantity"
                  type="number"
                  min="0"
                  step="1"
                  value={form.quantity}
                  onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 bg-slate-50 p-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-700">{t("ui.salePricesByCustomerTier")}</h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {PRICE_TIER_OPTIONS(t).map(({ key, label }) => (
                <div key={key} className="space-y-1.5">
                  <label htmlFor="label" className="mb-1 block text-xs font-medium text-slate-600">{label}</label>
                  <input id="label"
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.pricingTiers[key] ?? ""}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        pricingTiers: { ...form.pricingTiers, [key]: e.target.value },
                      })
                    }
                    className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="description" className="mb-1 block text-sm font-medium text-slate-700">{t("products.description")}</label>
            <input id="description"
              type="text"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50"
            >
              {t("common.cancel")}
            </button>
            <SubmitButton
              loading={saving}
              label={t("common.save")}
              loadingLabel={t("common.saving")}
              className="bg-blue-600 hover:bg-blue-700 text-white"
            >
              <Save size={16} />
            </SubmitButton>
          </div>
        </form>
      </div>
    </div>
  );
}
