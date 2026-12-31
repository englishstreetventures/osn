export const TEXT_LIMIT = 4000;
export const ADDRESS_LIMIT = 320;
export const textProblem = (_text: string): "empty" | "long" | null => null;
export const isReplyAddress = (_address: string): boolean => true;
