import { IGLESIA_ID } from '../../lib/firebase';
import { diasEntre } from '../../lib/fechas';

export interface Cumple {
  id: string;
  nombre: string;
  dia: number; // 1..31
  mes: number; // 1..12
  /** Año de nacimiento (opcional: hay quien prefiere no darlo). */
  anio?: number | null;
  foto?: string;
  telefono?: string;
  /** Nombre del responsable que registró al grupo familiar. */
  familia?: string;
  /** Id que agrupa al titular con sus hijos. */
  grupo?: string;
  parentesco: 'titular' | 'hijo';
  origen: 'link' | 'manual' | 'excel';
  enlace?: string;
  autorizaFoto: boolean;
  creado: string;
  /** Si vino de un Excel: de cuál (al subirlo de nuevo, se actualiza en vez de duplicar). */
  importacion?: { archivo: string; hoja: string; fecha: string };
  /** Ids de personas con el mismo nombre y fecha que se confirmó que son OTRAS personas (no se avisa como duplicado). */
  distintos?: string[];
  /** Quién lo agregó a mano (para mostrar si fue un líder, diácono o pastor). */
  autor?: { uid: string; nombre: string; rol: string };
}

export const ORIGEN_CUMPLE: Record<Cumple['origen'], string> = { link: 'Link', manual: 'Equipo', excel: 'Excel' };

const ROL_AUTOR: Record<string, string> = { superadmin: 'Pastor', pastor: 'Pastor', diacono: 'Diácono', lider: 'Líder' };

/** Quién lo registró: "Link", "Excel" o, si se agregó a mano, el rol de quien lo hizo (Líder, Diácono, Pastor). */
export function registradoPor(c: Pick<Cumple, 'origen' | 'autor'>): string {
  if (c.origen === 'manual') return (c.autor && ROL_AUTOR[c.autor.rol]) || ORIGEN_CUMPLE.manual;
  return ORIGEN_CUMPLE[c.origen] || 'Registro';
}

export const RUTA_CUMPLES = `iglesias/${IGLESIA_ID}/cumpleanos`;

export const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

const pad = (n: number) => String(n).padStart(2, '0');

export function textoFecha(c: Pick<Cumple, 'dia' | 'mes'>) {
  return `${c.dia} de ${MESES[c.mes - 1].toLowerCase()}`;
}

/** Fecha ISO del próximo cumpleaños (hoy cuenta como próximo). 29-feb cae el 28 en años no bisiestos. */
export function proximoCumple(c: Pick<Cumple, 'dia' | 'mes'>, hoy: string): string {
  const anio = Number(hoy.slice(0, 4));
  const fecha = (a: number) => {
    const bisiesto = (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
    const dia = c.mes === 2 && c.dia === 29 && !bisiesto ? 28 : c.dia;
    return `${a}-${pad(c.mes)}-${pad(dia)}`;
  };
  const este = fecha(anio);
  return este >= hoy ? este : fecha(anio + 1);
}

export function diasParaCumple(c: Pick<Cumple, 'dia' | 'mes'>, hoy: string) {
  return diasEntre(hoy, proximoCumple(c, hoy));
}

/** Años que cumple en su próximo cumpleaños (si se conoce el año). */
export function edadQueCumple(c: Cumple, hoy: string): number | null {
  if (!c.anio) return null;
  return Number(proximoCumple(c, hoy).slice(0, 4)) - c.anio;
}

export function partirFecha(iso: string): { dia: number; mes: number; anio: number } | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return { anio: Number(m[1]), mes: Number(m[2]), dia: Number(m[3]) };
}

/** "Hna. José  Martínez" → "jose martinez": para comparar nombres sin tildes, mayúsculas ni tratamiento. */
export function claveNombre(nombre: string) {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^(herman[oa]s?|hn[oa]s?|hno|hna)\.?\s+/, '')
    .replace(/[^a-z0-9ñ ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const sonDistintos = (a: Cumple, b: Cumple) => !!(a.distintos?.includes(b.id) || b.distintos?.includes(a.id));

/** Distancia de edición (letras cambiadas, de más o de menos). */
function distancia(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** Misma palabra o con un error de dedo ("Rodriguez" / "Rodrigues"); las cortas tienen que ser iguales. */
const palabraParecida = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 5 && distancia(a, b) <= 1);

/**
 * ¿Pueden ser la misma persona escrita distinto? Mismo nombre sin tildes ni "Hna.", con o sin segundo nombre o
 * apellido ("María Gómez" / "María José Gómez Pérez"), en otro orden o con un error de dedo.
 * Se usa solo junto con la misma fecha de cumpleaños, así que no hace falta ser más estricto.
 */
export function nombresParecidos(a: string, b: string) {
  const ka = claveNombre(a);
  const kb = claveNombre(b);
  if (!ka || !kb) return false;
  if (ka === kb || ka.replace(/ /g, '') === kb.replace(/ /g, '')) return true;
  const pa = ka.split(' ');
  const pb = kb.split(' ');
  const [corto, largo] = pa.length <= pb.length ? [pa, pb] : [pb, pa];
  // Todas las palabras del nombre más corto están en el otro (si es una sola, tiene que ser el primer nombre).
  const libres = [...largo];
  const todas = corto.every((p) => {
    const i = libres.findIndex((q) => palabraParecida(p, q));
    if (i < 0) return false;
    libres.splice(i, 1);
    return true;
  });
  if (!todas) return false;
  return corto.length >= 2 || palabraParecida(corto[0], largo[0]);
}

/**
 * Personas con la misma fecha y el mismo nombre (o escrito parecido) que nadie ha marcado como personas diferentes.
 * Cada grupo tiene al menos dos registros.
 */
export function posiblesDuplicados(lista: Cumple[]): Cumple[][] {
  const porFecha = new Map<string, Cumple[]>();
  for (const c of lista) porFecha.set(`${c.dia}|${c.mes}`, [...(porFecha.get(`${c.dia}|${c.mes}`) || []), c]);
  const grupos: Cumple[][] = [];
  for (const mismos of porFecha.values()) {
    if (mismos.length < 2) continue;
    // Se juntan en grupos los que se parecen entre sí (si A~B y B~C, van los tres juntos).
    const padre = mismos.map((_, i) => i);
    const raiz = (i: number): number => (padre[i] === i ? i : (padre[i] = raiz(padre[i])));
    mismos.forEach((a, i) =>
      mismos.slice(i + 1).forEach((b, j) => {
        if (!sonDistintos(a, b) && nombresParecidos(a.nombre, b.nombre)) padre[raiz(i + 1 + j)] = raiz(i);
      }),
    );
    const porRaiz = new Map<number, Cumple[]>();
    mismos.forEach((c, i) => porRaiz.set(raiz(i), [...(porRaiz.get(raiz(i)) || []), c]));
    grupos.push(...[...porRaiz.values()].filter((g) => g.length > 1));
  }
  return grupos;
}

/** Registros con el mismo nombre (o parecido) y la misma fecha que `datos` (sin contarse a sí mismo ni a los ya marcados como otra persona). */
export function mismosQue(lista: Cumple[], datos: Pick<Cumple, 'nombre' | 'dia' | 'mes'> & { id?: string; distintos?: string[] }): Cumple[] {
  return lista.filter(
    (c) =>
      c.id !== datos.id &&
      c.dia === datos.dia &&
      c.mes === datos.mes &&
      nombresParecidos(c.nombre, datos.nombre) &&
      !datos.distintos?.includes(c.id) &&
      !(datos.id && c.distintos?.includes(datos.id)),
  );
}

/** Une dos registros de la misma persona: se queda el más completo (con foto, más datos, el más antiguo) y toma lo que le falte del otro. */
export function unirRegistros(a: Cumple, b: Cumple): { queda: Cumple; sobra: Cumple } {
  const puntos = (c: Cumple) => (c.foto ? 4 : 0) + (c.telefono ? 1 : 0) + (c.anio ? 1 : 0) + (c.familia ? 1 : 0);
  const [q, s] = puntos(a) > puntos(b) || (puntos(a) === puntos(b) && (a.creado || '') <= (b.creado || '')) ? [a, b] : [b, a];
  const distintos = [...new Set([...(q.distintos || []), ...(s.distintos || [])])].filter((id) => id !== q.id && id !== s.id);
  return {
    queda: {
      ...q,
      telefono: q.telefono || s.telefono || '',
      anio: q.anio || s.anio || null,
      familia: q.familia || s.familia || '',
      foto: q.foto || s.foto || '',
      autorizaFoto: q.foto ? q.autorizaFoto : s.foto ? s.autorizaFoto : q.autorizaFoto,
      ...(distintos.length ? { distintos } : {}),
    },
    sobra: s,
  };
}

/** Cómo se le dice en el saludo: el primer nombre, o "Tía Marcela" / "Pastora Eliza" si lleva tratamiento. */
export function nombreDeSaludo(nombre: string) {
  const p = nombre.trim().split(/\s+/);
  const tratamiento = /^(t[ií][oa]s?|pastor(a)?|pr|pra|abuel[oa]|diacono|di[aá]cono|diaconisa|evangelista|misionera?|ap[oó]stol)\.?$/i;
  return p.length > 1 && tratamiento.test(p[0]) ? `${p[0]} ${p[1]}` : p[0] || nombre;
}

export function mensajeFelicitacion(c: Cumple, iglesia: string) {
  return `🎉 ¡Feliz cumpleaños, ${nombreDeSaludo(c.nombre)}! 🎂\n\nQue el Señor te bendiga y te guarde; que haga resplandecer su rostro sobre ti. (Números 6:24-25)\n\nCon cariño, tu familia de ${iglesia}.`;
}
