export function displayOrderReference(id: string, prefix: "SO" | "PO"): string {
  return `${prefix}-${id.slice(-8).toUpperCase()}`;
}
