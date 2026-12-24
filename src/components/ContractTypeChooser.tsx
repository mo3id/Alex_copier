"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import FormModal from "@/components/FormModal";
import { useI18n } from "@/i18n/context";

/**
 * The contract-type step before the contract form opens.
 *
 * A contract is not one thing: a maintenance-only contract, one that includes
 * parts, one that includes printing, a rental, a visit, a warranty, an archive
 * entry and a contract-required record all live in the same list, and the type
 * decides the collection's party type. So the type is chosen here, once, and the
 * form opens with it already set — the accountant still reviews and confirms,
 * and nothing is created until they do.
 */
const CONTRACT_TYPES = [
  "MAINTENANCE_ONLY",
  "MAINTENANCE_AND_PARTS",
  "MAINTENANCE_AND_PRINTING",
  "RENTAL",
  "VISIT",
  "WARRANTY",
  "ARCHIVE",
  "CONTRACT_REQUIRED",
] as const;

export default function ContractTypeChooser({
  open,
  onClose,
  companyId,
  customerId,
  machineId,
  value,
}: {
  open: boolean;
  onClose: () => void;
  companyId?: string | null;
  customerId?: string | null;
  machineId?: string | null;
  value?: string | number | null;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [contractType, setContractType] = useState<string>("MAINTENANCE_ONLY");

  const openForm = () => {
    const params = new URLSearchParams({ add: "1", type: contractType });
    if (companyId) params.set("companyId", companyId);
    if (customerId) params.set("customerId", customerId);
    // The machine picker only lists the chosen customer's machines, so the
    // machine travels with its owner and never on its own.
    if (machineId && customerId) params.set("machineId", machineId);
    if (value !== null && value !== undefined && String(value) !== "") params.set("value", String(value));
    onClose();
    router.push(`/contracts?${params.toString()}`);
  };

  return (
    <FormModal open={open} onClose={onClose} title={t("contracts.createContractTitle")}>
      <div className="space-y-4">
        <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">{t("contracts.createContractHint")}</p>
        <div className="space-y-1.5">
          <label htmlFor="type" className="block text-sm font-medium text-slate-700">{t("contracts.type")}</label>
          <select id="type"
            value={contractType}
            onChange={(e) => setContractType(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {CONTRACT_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`reports.contractTypes.${type}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
            {t("common.cancel")}
          </button>
          <button type="button" onClick={openForm} className="rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700">
            {t("contracts.createContractOpen")}
          </button>
        </div>
      </div>
    </FormModal>
  );
}
