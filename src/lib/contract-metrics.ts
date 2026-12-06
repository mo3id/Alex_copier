export interface ContractMetricRow {
  status: string;
  value: number | null | undefined;
}

/** Every contract's value, whatever its status — the figure the reports show. */
export function sumContractValue(contracts: ContractMetricRow[]): number {
  return contracts.reduce((sum, contract) => sum + (Number(contract.value) || 0), 0);
}

export function sumActiveContractValue(contracts: ContractMetricRow[]): number {
  return contracts.reduce(
    (sum, contract) => contract.status === "ACTIVE" ? sum + (Number(contract.value) || 0) : sum,
    0,
  );
}

export function hasEnteredContractValues(values: (number | null | undefined)[]): boolean {
  return values.some((value) => Number(value) > 0);
}
