/**
 * The edit form's starting values for a warehouse.
 *
 * It used to take the company's name, so opening «تعديل» on any warehouse
 * pre-filled the company name and saving renamed the warehouse to it — on the
 * main warehouse that silently renamed the company's store. The warehouse's own
 * name is the only correct starting value.
 */
export interface WarehouseForForm {
  name: string;
  companyId: string;
  isMain: boolean;
}

export function warehouseEditForm(warehouse: WarehouseForForm): WarehouseForForm {
  return { name: warehouse.name, companyId: warehouse.companyId, isMain: warehouse.isMain };
}
