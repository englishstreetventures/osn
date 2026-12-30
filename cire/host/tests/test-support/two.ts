/** A day, month, hour or minute as ISO text writes it: 6 is "06". */
export const two = (n: number): string => String(n).padStart(2, "0");
