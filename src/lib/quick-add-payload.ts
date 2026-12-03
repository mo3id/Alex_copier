export interface QuickAddPayloadField {
  key: string;
  type?: string;
}

export function buildQuickAddPayload(
  fields: QuickAddPayloadField[],
  values: Record<string, string>,
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const field of fields) {
    const value = values[field.key];
    if (value === undefined) continue;
    if (field.type === "number") {
      body[field.key] = value === "" ? null : Number(value);
    } else {
      body[field.key] = value === "" ? null : value;
    }
  }
  return body;
}
