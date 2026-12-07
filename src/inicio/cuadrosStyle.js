// Grilla de cuadrados del Inicio (la usan "Para hacer hoy" y "Mis pendientes").
export const GRILLA_CUADROS = { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 12 };

// Columnas de la fila de resumen del Inicio para que las filas queden parejas: 8 cuadros = 4 + 4, 6 = 3 + 3, hasta 5 en una sola fila.
export const columnasPara = (n) => (n <= 5 ? Math.max(1, n) : n === 6 || n === 9 ? 3 : 4);
