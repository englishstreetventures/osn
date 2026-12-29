const Real = Intl.NumberFormat;

/** Give every currency this many decimals wherever a caller names none, as one browser or another may. */
export function browserThatGives(decimals: number): void {
  Intl.NumberFormat = class extends Real {
    constructor(locale?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
      super(locale ?? "en-AU", {
        ...(options?.style === "currency"
          ? { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
          : {}),
        ...options,
      });
    }
  } as typeof Intl.NumberFormat;
}

export function realBrowser(): void {
  Intl.NumberFormat = Real;
}
