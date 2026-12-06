// Name filtering modes
export enum NameFiltering {
  // Не фильтровать имена anything goes
  None = "None",
  // Only stop the more severe names
  Low = "Low",
  // Stop anything thats above mild
  Medium = "Medium",
  // Filter out any names that might be inappropriate
  High = "High"
}

export const nameFilterText: Record<NameFiltering, string> = {
  [NameFiltering.None]: "Не фильтровать имена",
  [NameFiltering.Low]: "Блокировать жёстко запрещённое + наиболее грубые имена",
  [NameFiltering.Medium]: "Блокировать жёстко запрещённое + всё выше мягкого уровня",
  [NameFiltering.High]: "Блокировать жёстко запрещённое + максимально строгая проверка"
};
