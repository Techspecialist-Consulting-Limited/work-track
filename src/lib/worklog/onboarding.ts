/** Profile text fields are trimmed and length-capped. */
export function validateProfileField(value: string | undefined, max: number): string {
  return (value ?? "").trim().slice(0, max);
}
