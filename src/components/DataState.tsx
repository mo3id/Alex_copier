"use client";

import type { ReactNode } from "react";
import { useI18n } from "@/i18n/context";
import PrinterLoader from "@/components/PrinterLoader";

interface DataStateProps {
  loading: boolean;
  empty?: boolean;
  emptyText?: string;
  label?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
  children: ReactNode;
}

export default function DataState({
  loading,
  empty = false,
  emptyText,
  label,
  size = "md",
  className = "min-h-[180px]",
  children,
}: DataStateProps) {
  const { t } = useI18n();

  if (loading) {
    return (
      <div className={`flex w-full items-center justify-center px-4 py-8 ${className}`} role="status" aria-live="polite">
        <PrinterLoader size={size} label={label || t("common.loading")} />
      </div>
    );
  }

  if (empty) {
    return (
      <div className={`flex w-full items-center justify-center px-4 py-8 ${className}`}>
        <p className="text-sm text-gray-500">{emptyText || t("common.noData")}</p>
      </div>
    );
  }

  return <>{children}</>;
}
