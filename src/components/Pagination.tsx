"use client";

import { useI18n } from "@/i18n/context";
import { formatNumberAr } from "@/lib/format-number";

interface PaginationProps {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  totalItems?: number;
  pageSize?: number;
  /** Keep the «عرض 1 - n من n» line when everything fits on one page. */
  showSummaryWhenSinglePage?: boolean;
}

export default function Pagination({ currentPage, totalPages, onPageChange, totalItems, pageSize, showSummaryWhenSinglePage }: PaginationProps) {
  const { t } = useI18n();
  if (totalPages <= 1) {
    // A filtered list that fits on one page still has to say how many rows it
    // shows: without this the count vanished exactly when a filter was applied.
    if (!showSummaryWhenSinglePage || totalItems == null || pageSize == null) return null;
    return (
      <div className="flex items-center mt-4 px-4 py-3 bg-white rounded-xl shadow-sm">
        <span className="text-xs sm:text-sm text-gray-500 text-center">
          {t("pagination.showing")} {formatNumberAr(totalItems === 0 ? 0 : 1)} - {formatNumberAr(Math.min(totalItems, pageSize))} {t("pagination.of")} {formatNumberAr(totalItems)}
        </span>
      </div>
    );
  }

  const pages: (number | "...")[] = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pages.push(i);
  } else {
    pages.push(1);
    if (currentPage > 3) pages.push("...");
    for (let i = Math.max(2, currentPage - 1); i <= Math.min(totalPages - 1, currentPage + 1); i++) {
      pages.push(i);
    }
    if (currentPage < totalPages - 2) pages.push("...");
    pages.push(totalPages);
  }

  return (
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between mt-4 px-4 py-3 bg-white rounded-xl shadow-sm">
      {totalItems != null && pageSize != null && (
        <span className="text-xs sm:text-sm text-gray-500 text-center">
          {t("pagination.showing")} {formatNumberAr((currentPage - 1) * pageSize + 1)} - {formatNumberAr(Math.min(currentPage * pageSize, totalItems))} {t("pagination.of")} {formatNumberAr(totalItems)}
        </span>
      )}
      <div className="flex items-center gap-1 flex-wrap justify-center">
        <button
          onClick={() => onPageChange(currentPage - 1)}
          disabled={currentPage === 1}
          className="px-3 py-1 rounded-lg text-sm border border-gray-300 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {t("pagination.prev")}
        </button>
        {pages.map((page, i) =>
          page === "..." ? (
            <span key={`dots-${i}`} className="px-2 py-1 text-sm text-gray-400">...</span>
          ) : (
            <button
              key={page}
              onClick={() => onPageChange(page)}
              className={`px-3 py-1 rounded-lg text-sm border ${
                currentPage === page
                  ? "bg-blue-600 text-white border-blue-600"
                  : "border-gray-300 hover:bg-gray-100"
              }`}
            >
              {typeof page === "number" ? formatNumberAr(page) : page}
            </button>
          )
        )}
        <button
          onClick={() => onPageChange(currentPage + 1)}
          disabled={currentPage === totalPages}
          className="px-3 py-1 rounded-lg text-sm border border-gray-300 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {t("pagination.next")}
        </button>
      </div>
    </div>
  );
}
