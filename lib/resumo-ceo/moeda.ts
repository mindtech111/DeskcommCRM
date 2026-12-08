const INT = new Intl.NumberFormat("pt-BR");

export function inteiro(n: number): string {
  return INT.format(Math.round(n));
}

export function reais(cents: number): string {
  const valor = cents / 100;
  const inteiroValor = Number.isInteger(valor);
  return valor.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: inteiroValor ? 0 : 2,
    maximumFractionDigits: inteiroValor ? 0 : 2,
  });
}

export function minutos(valor: number | null): string {
  if (valor == null || Number.isNaN(valor)) return "—";
  if (valor < 60) {
    const texto = (Math.round(valor * 10) / 10).toFixed(1).replace(".", ",");
    return `${texto} min`;
  }
  const horas = Math.floor(valor / 60);
  const resto = Math.round(valor % 60);
  return `${horas} h ${resto} min`;
}

export function percentual(numerador: number, denominador: number): string {
  if (denominador <= 0) return "—";
  return `${Math.round((numerador / denominador) * 100)}%`;
}
