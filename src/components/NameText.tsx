/**
 * اسم طويل في جدول: يتقصّر بصريًا وبيفضل كامل في التلميح.
 *
 * A long name used to leave its cell: the column grew, the table went into a
 * horizontal scroll and the row doubled in height, so one product made the
 * whole list hard to read. The name is still there — hover shows all of it —
 * and it can no longer push the table around.
 */
export default function NameText({
  text,
  className = "",
  maxWidth = "18rem",
}: {
  text: string | null | undefined;
  className?: string;
  maxWidth?: string;
}) {
  const value = text ?? "";
  return (
    <span
      className={`block truncate align-bottom ${className}`}
      style={{ maxWidth }}
      title={value}
      dir="auto"
    >
      {value}
    </span>
  );
}
