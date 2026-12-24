/**
 * The refusal for one field, printed under that field.
 *
 * A validation error belongs next to the input that caused it and stays there
 * until the value is fixed. A toast that vanishes left the person with a saved-
 * looking dialog and no idea which box to correct.
 */
export function FormFieldError({ id, message }: { id?: string; message?: string | null }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="mt-1 text-xs font-medium text-red-600">
      {message}
    </p>
  );
}
