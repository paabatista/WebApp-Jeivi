import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { ejecutarLote, type OperacionLote } from '../../lib/datos';
import { nuevoId } from '../../lib/enlaces';
import { explicarError } from '../../lib/errores';
import { COLUMNA_ID, descargar, nuevoLibro } from '../finanzas/exportar';
import { ACEPTA_ARCHIVOS, leerArchivo, type Hoja } from '../finanzas/importar/leerArchivo';
import { normalizarNombre, texto } from '../finanzas/importar/normalizar';
import { leerWord } from './leerWord';
import { MESES, ORIGEN_CUMPLE, RUTA_CUMPLES, textoFecha, type Cumple } from './datos';
import {
  CAMPOS_CUMPLE,
  ETIQUETA_CUMPLE,
  datosActualizados,
  decidirAcciones,
  filaEncabezadoCumples,
  marcarRepetidos,
  mesDeHoja,
  procesarCumples,
  sugerirMapeoCumples,
  type Accion,
  type Decision,
  decisionInicial,
  opcionesDuplicado,
  resolverDuplicado,
  type FilaCumple,
  type MapeoCumple,
} from './importarDatos';

const pad = (n: number) => String(n).padStart(2, '0');
const fechaExcel = (c: Pick<Cumple, 'dia' | 'mes' | 'anio'>) => `${pad(c.dia)}/${pad(c.mes)}${c.anio ? `/${c.anio}` : ''}`;

const COLUMNAS = [
  { header: 'Nombre', key: 'nombre', width: 30 },
  { header: 'Fecha de nacimiento', key: 'fecha', width: 20 },
  { header: 'WhatsApp', key: 'telefono', width: 16 },
  { header: 'Familia', key: 'familia', width: 24 },
  { header: 'Tipo', key: 'tipo', width: 10 },
];

/** Excel con todos los cumpleaños: se puede editar y volver a subir (la columna ID Jeivi evita duplicados). */
export async function exportarCumples(lista: Cumple[]) {
  const { libro, hoja } = await nuevoLibro();
  hoja(
    'Cumpleaños',
    [...COLUMNAS, { header: 'Registrado por', key: 'origen', width: 14 }, { header: COLUMNA_ID, key: 'id', width: 22 }],
    [...lista]
      .sort((a, b) => a.mes - b.mes || a.dia - b.dia)
      .map((c) => ({
        nombre: c.nombre,
        fecha: fechaExcel(c),
        telefono: c.telefono || '',
        familia: c.familia || '',
        tipo: c.parentesco === 'hijo' ? 'Hijo/a' : 'Adulto',
        origen: ORIGEN_CUMPLE[c.origen] || '',
        id: c.id,
      })),
  );
  await descargar(libro, 'cumpleanos.xlsx');
}

async function descargarPlantillaCumples() {
  const { libro, hoja } = await nuevoLibro();
  const instr = libro.addWorksheet('Instrucciones');
  instr.getColumn(1).width = 100;
  [
    'PLANTILLA DE CUMPLEAÑOS — JEIVI',
    '',
    'Una fila por persona. Súbela en Cumpleaños → Registros → Importar Excel.',
    '• Fecha de nacimiento: 15/03/1985, o solo 15/03 si no quieren dar el año.',
    '• Tipo: Adulto o Hijo/a.  Familia: para agrupar a los hijos con sus papás (ej. Familia Pérez).',
    '• Si ya tienen su propia lista, súbanla tal cual: Jeivi reconoce las columnas.',
    '• Cuando la actualicen, vuelvan a subirla: lo que ya estaba se actualiza y no se duplica.',
  ].forEach((t, i) => {
    instr.getCell(i + 1, 1).value = t;
    if (i === 0) instr.getCell(i + 1, 1).font = { bold: true, size: 14 };
  });
  hoja('Cumpleaños', COLUMNAS, [
    { nombre: 'María Pérez', fecha: '15/03/1985', telefono: '61234567', familia: 'Familia Pérez', tipo: 'Adulto' },
    { nombre: 'Sofía Pérez', fecha: '02/09', telefono: '', familia: 'Familia Pérez', tipo: 'Hijo/a' },
  ]);
  await descargar(libro, 'plantilla-cumpleanos-jeivi.xlsx');
}

function textoAccion(f: FilaCumple, a: Accion | null | undefined): { texto: string; clase: string } {
  if (f.omitida) return { texto: `Se omite: ${f.omitida}`, clase: 'suave' };
  if (!a) return { texto: '…', clase: 'suave' };
  if (a.tipo === 'nuevo') return { texto: 'Nuevo', clase: 'texto-exito' };
  if (a.tipo === 'actualizar') return { texto: 'Se actualiza', clase: 'texto-exito' };
  if (a.tipo === 'completar') return { texto: a.campos.length ? `Se une y completa: ${a.campos.join(', ')}` : 'Se une con el registrado', clase: 'texto-exito' };
  if (a.tipo === 'duplicado') return { texto: a.detalle, clase: 'texto-aviso' };
  return { texto: a.detalle, clase: 'suave' };
}

export function ImportarCumples({ lista }: { lista: Cumple[] }) {
  const [archivo, setArchivo] = useState<File | null>(null);
  const [hojas, setHojas] = useState<Hoja[]>([]);
  const [hojaIdx, setHojaIdx] = useState(0);
  const [juntar, setJuntar] = useState(false);
  const [esWord, setEsWord] = useState(false);
  const [filaEnc, setFilaEnc] = useState(0);
  const [mapeo, setMapeo] = useState<MapeoCumple>({});
  const [mesHoja, setMesHoja] = useState<number | null>(null);
  const [acciones, setAcciones] = useState<(Accion | null)[]>([]);
  /** Lo que se eligió en cada posible duplicado (por fila). */
  const [decisiones, setDecisiones] = useState<Record<string, Decision>>({});
  const [progreso, setProgreso] = useState('');
  const [resultado, setResultado] = useState('');
  const [error, setError] = useState('');

  const hoja = hojas[hojaIdx];
  // Se pueden importar juntas: las hojas por mes de un Excel, o todas las tablas y listas de un Word.
  const juntables = useMemo(() => (esWord ? hojas : hojas.filter((h) => mesDeHoja(h.nombre))), [hojas, esWord]);

  function prepararHoja(h: Hoja) {
    const fila = filaEncabezadoCumples(h);
    setFilaEnc(fila);
    setMapeo(sugerirMapeoCumples((h.filas[fila] || []).map(texto)));
    setMesHoja(mesDeHoja(h.nombre));
  }

  async function elegirArchivo(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setError('');
    setResultado('');
    try {
      const esWord = /\.docx?$/i.test(f.name);
      const hs = esWord ? await leerWord(f) : await leerArchivo(f);
      // En Word se abre la tabla (o lista) más larga; en Excel, la primera hoja que no sea de instrucciones.
      const inicio = esWord
        ? hs.reduce((mejor, h, i) => (h.filas.length > hs[mejor].filas.length ? i : mejor), 0)
        : Math.max(0, hs.findIndex((h) => !/instruc|resumen/i.test(h.nombre)));
      setArchivo(f);
      setHojas(hs);
      setHojaIdx(inicio);
      setEsWord(esWord);
      setJuntar(esWord ? hs.length >= 2 : hs.filter((h) => mesDeHoja(h.nombre)).length >= 2);
      prepararHoja(hs[inicio]);
    } catch (err) {
      setError((err as Error).message || 'No se pudo leer el archivo.');
    }
  }

  const filas = useMemo<FilaCumple[]>(() => {
    if (!hoja) return [];
    if (juntar && juntables.length >= 2) {
      return marcarRepetidos(
        juntables.flatMap((h) => {
          const fe = filaEncabezadoCumples(h);
          return procesarCumples(h, fe, sugerirMapeoCumples((h.filas[fe] || []).map(texto)), mesDeHoja(h.nombre));
        }),
      );
    }
    return marcarRepetidos(procesarCumples(hoja, filaEnc, mapeo, mesHoja));
  }, [hoja, juntar, juntables, filaEnc, mapeo, mesHoja]);

  useEffect(() => {
    let vivo = true;
    setAcciones([]);
    setDecisiones({});
    decidirAcciones(filas, lista).then((a) => vivo && setAcciones(a));
    return () => {
      vivo = false;
    };
  }, [filas, lista]);

  const claveFila = (f: FilaCumple) => `${f.hoja}|${f.fila}`;
  // Lo que de verdad se hará con cada fila (los posibles duplicados según lo elegido).
  const efectivas = acciones.map((a, i) => (a?.tipo === 'duplicado' ? resolverDuplicado(a, decisiones[claveFila(filas[i])] ?? decisionInicial(a)) : a));
  const duplicados = acciones.filter((a) => a?.tipo === 'duplicado').length;
  const cuenta = (t: Accion['tipo']) => efectivas.filter((a) => a?.tipo === t).length;
  const nuevos = cuenta('nuevo');
  const actualizan = cuenta('actualizar');
  const completan = cuenta('completar');
  const yaEstan = cuenta('existe');
  const omitidas = filas.filter((f) => f.omitida).length;
  const porGuardar = nuevos + actualizan + completan;
  const encabezados = hoja?.filas[filaEnc]?.map(texto) || [];
  const faltaNombre = !juntar && mapeo.nombre === undefined;
  const faltaFecha = !juntar && mapeo.fecha === undefined && mapeo.dia === undefined;
  const listo = !!archivo && acciones.length === filas.length && porGuardar > 0 && !progreso && !faltaNombre;

  async function importar() {
    if (!archivo || !listo) return;
    setError('');
    setResultado('');
    const ahora = new Date().toISOString();
    const importacion = { archivo: archivo.name, hoja: juntar ? (esWord ? 'Todo el documento' : 'Hojas por mes') : hoja.nombre, fecha: ahora };
    const porId = new Map(lista.map((c) => [c.id, c]));
    // Hijos y papás de la misma familia quedan en el mismo grupo.
    const grupos = new Map<string, string>();
    lista.forEach((c) => c.familia && c.grupo && grupos.set(normalizarNombre(c.familia), c.grupo));
    const grupoDe = (familia: string) => {
      const k = normalizarNombre(familia);
      if (!k) return nuevoId(12);
      if (!grupos.has(k)) grupos.set(k, nuevoId(12));
      return grupos.get(k)!;
    };

    const ops: OperacionLote[] = [];
    filas.forEach((f, i) => {
      const a = efectivas[i];
      if (!a || a.tipo === 'existe' || a.tipo === 'duplicado') return;
      const antes = porId.get(a.id);
      const { id: _id, ...previo } = (antes || {}) as Partial<Cumple>;
      let data: Record<string, unknown>;
      if (a.tipo === 'nuevo' || !antes) {
        const nuevo: Omit<Cumple, 'id'> = {
          nombre: f.nombre,
          dia: f.dia,
          mes: f.mes,
          anio: f.anio,
          foto: '',
          telefono: f.telefono,
          familia: f.familia,
          grupo: grupoDe(f.familia),
          parentesco: f.parentesco || 'titular',
          origen: 'excel',
          enlace: '',
          autorizaFoto: true,
          creado: ahora,
          importacion,
          ...(a.tipo === 'nuevo' && a.distintoDe ? { distintos: [a.distintoDe] } : {}),
        };
        data = nuevo;
      } else if (a.tipo === 'completar') {
        // Se confirmó que es la misma persona: se le completan los datos y queda ligada a este Excel
        // (al volver a subirlo ya no se pregunta de nuevo).
        data = {
          ...previo,
          telefono: previo.telefono || f.telefono,
          anio: previo.anio || f.anio,
          familia: previo.familia || f.familia,
          importacion,
        };
      } else {
        // Queda ligado a este Excel: al volver a subirlo se actualiza sin preguntar.
        data = { ...previo, ...datosActualizados(antes, f), importacion };
      }
      ops.push({ tipo: 'guardar', ruta: `${RUTA_CUMPLES}/${a.id}`, data });
    });

    try {
      await ejecutarLote(ops, (n) => setProgreso(`Guardando… ${n} de ${ops.length}`), `Excel "${archivo.name}" → cumpleaños`);
      setResultado(
        [`${nuevos} nuevo(s)`, actualizan ? `${actualizan} actualizado(s)` : '', completan ? `${completan} unido(s) con su registro` : '', yaEstan ? `${yaEstan} sin tocar (ya estaban u omitidos)` : '']
          .filter(Boolean)
          .join(', '),
      );
    } catch (err) {
      setError(explicarError(err));
    } finally {
      setProgreso('');
    }
  }

  return (
    <div className="pila">
      <section className="tarjeta">
        <h2 className="con-icono">
          <FileSpreadsheet size={22} /> Importar cumpleaños desde Excel
        </h2>
        <p className="suave">
          Sube la lista que ya tienen: Excel (.xlsx, .xls, .csv) o Word (.docx), sea una tabla o una lista escrita. Jeivi reconoce las columnas y te muestra una vista previa antes de guardar. Cuando
          la actualicen, vuelvan a subirla: lo nuevo se agrega, lo que cambió se actualiza y nadie se duplica. A quien ya se registró por el
          link solo se le completan los datos que le falten.
        </p>
        <div className="acciones">
          <label className="boton primario subir-archivo">
            <Upload size={16} /> {archivo ? 'Subir otro archivo' : 'Elegir archivo'}
            <input type="file" accept={`${ACEPTA_ARCHIVOS},.docx,.doc`} hidden onChange={elegirArchivo} />
          </label>
          <button className="boton" onClick={() => descargarPlantillaCumples()}>
            <Download size={16} /> Descargar plantilla
          </button>
          {lista.length > 0 && (
            <button className="boton" onClick={() => exportarCumples(lista)}>
              <Download size={16} /> Descargar la lista actual
            </button>
          )}
        </div>
        {error && <div className="error">{error}</div>}
      </section>

      {hoja && archivo && (
        <section className="tarjeta formulario">
          <p className="suave pequeno">
            Archivo: <strong>{archivo.name}</strong>
            {hojas.length > 1 ? ` · ${hojas.length} hojas` : ''}
          </p>
          {juntables.length >= 2 && (
            <label className="interruptor">
              <input type="checkbox" checked={juntar} onChange={(e) => setJuntar(e.target.checked)} />
              <span>
                {esWord
                  ? `El documento tiene ${juntables.length} listas o tablas (${juntables.map((h) => h.nombre).join(', ')}). Importarlas todas juntas.`
                  : `El Excel tiene una hoja por mes (${juntables.length} hojas). Importarlas todas juntas.`}
              </span>
            </label>
          )}
          {!juntar && (
            <>
              <div className="fila">
                {hojas.length > 1 && (
                  <label>
                    Hoja
                    <select
                      value={hojaIdx}
                      onChange={(e) => {
                        const i = Number(e.target.value);
                        setHojaIdx(i);
                        prepararHoja(hojas[i]);
                      }}
                    >
                      {hojas.map((h, i) => (
                        <option key={h.nombre + i} value={i}>
                          {h.nombre}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  Fila de los títulos
                  <select
                    value={filaEnc}
                    onChange={(e) => {
                      const f = Number(e.target.value);
                      setFilaEnc(f);
                      setMapeo(sugerirMapeoCumples((hoja.filas[f] || []).map(texto)));
                    }}
                  >
                    {hoja.filas.slice(0, 15).map((f, i) => (
                      <option key={i} value={i}>
                        Fila {i + 1}: {f.map(texto).filter(Boolean).slice(0, 4).join(' · ').slice(0, 60) || '(vacía)'}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Mes de la lista (si solo trae el día)
                  <select value={mesHoja ?? ''} onChange={(e) => setMesHoja(e.target.value ? Number(e.target.value) : null)}>
                    <option value="">— Viene en el Excel —</option>
                    {MESES.map((m, i) => (
                      <option key={m} value={i + 1}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <h3>Columnas</h3>
              <div className="fila">
                {CAMPOS_CUMPLE.filter((c) => c !== 'id' || mapeo.id !== undefined).map((c) => (
                  <label key={c}>
                    {ETIQUETA_CUMPLE[c]}
                    {c === 'nombre' ? ' *' : ''}
                    <select value={mapeo[c] ?? ''} onChange={(e) => setMapeo((m) => ({ ...m, [c]: e.target.value === '' ? undefined : Number(e.target.value) }))}>
                      <option value="">— No está —</option>
                      {encabezados.map((h, i) => (
                        <option key={i} value={i}>
                          {h || `Columna ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              {faltaNombre && <div className="aviso">Indica qué columna tiene el nombre.</div>}
              {!faltaNombre && faltaFecha && !mesHoja && <div className="aviso">Indica qué columna tiene la fecha de cumpleaños (o el día y el mes).</div>}
            </>
          )}

          <h3>Vista previa</h3>
          <div className="kpis">
            <div className="tarjeta kpi">
              <span>Nuevos</span>
              <strong className="texto-exito">{nuevos}</strong>
            </div>
            <div className="tarjeta kpi">
              <span>Se actualizan / completan</span>
              <strong>{actualizan + completan}</strong>
            </div>
            <div className="tarjeta kpi">
              <span>Sin cambios / ya estaban</span>
              <strong>{yaEstan}</strong>
            </div>
            <div className="tarjeta kpi">
              <span>Filas que se omiten</span>
              <strong>{omitidas}</strong>
            </div>
            {duplicados > 0 && (
              <div className="tarjeta kpi">
                <span>Posibles duplicados</span>
                <strong className="texto-aviso">{duplicados}</strong>
              </div>
            )}
          </div>
          {duplicados > 0 && (
            <div className="aviso con-icono">
              <AlertTriangle size={18} />
              <span>
                Hay {duplicados} posible{duplicados === 1 ? '' : 's'} duplicado{duplicados === 1 ? '' : 's'}: personas con el mismo nombre (o escrito parecido) que ya están registradas o que
                aparecen dos veces en el archivo. En la columna “Qué pasa” elige en cada una si es la misma persona (unir), si son personas diferentes
                (agregar) u omitirla.
              </span>
            </div>
          )}
          <div className="tabla-envoltura">
            <table className="tabla">
              <thead>
                <tr>
                  <th>Fila</th>
                  <th>Nombre</th>
                  <th>Cumpleaños</th>
                  <th>WhatsApp</th>
                  <th>Familia</th>
                  <th>Qué pasa</th>
                </tr>
              </thead>
              <tbody>
                {filas.slice(0, 150).map((f, i) => {
                  const a = acciones[i];
                  const e = textoAccion(f, efectivas[i]);
                  return (
                    <tr key={`${f.hoja}-${f.fila}`} className={f.omitida ? 'omitida' : a?.tipo === 'duplicado' ? 'fila-duplicado' : ''}>
                      <td>{juntar ? `${f.hoja} · ${f.fila}` : f.fila}</td>
                      <td>
                        {f.nombre || '—'}
                        {f.parentesco === 'hijo' && <span className="chip mini">hijo/a</span>}
                      </td>
                      <td>{f.dia ? `${textoFecha(f)}${f.anio ? ` ${f.anio}` : ''}` : '—'}</td>
                      <td>{f.telefono || '—'}</td>
                      <td>{f.familia || '—'}</td>
                      <td className={a?.tipo === 'duplicado' ? '' : e.clase}>
                        {a?.tipo === 'duplicado' ? (
                          <div className="decision-duplicado">
                            <span className="texto-aviso con-icono pequeno">
                              <AlertTriangle size={14} /> {a.detalle}
                            </span>
                            <select
                              value={decisiones[claveFila(f)] ?? decisionInicial(a)}
                              onChange={(ev) => setDecisiones((d) => ({ ...d, [claveFila(f)]: ev.target.value as Decision }))}
                            >
                              {opcionesDuplicado(a).map((o) => (
                                <option key={o.valor} value={o.valor}>
                                  {o.texto}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          e.texto
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filas.length > 150 && <p className="suave pequeno">…y {filas.length - 150} filas más.</p>}
          </div>
          {progreso && <div className="aviso">{progreso}</div>}
          {resultado && (
            <div className="exito con-icono">
              <CheckCircle2 size={18} /> Listo: {resultado}. <Link to="/m/cumpleanos/registros">Ver registros</Link>
            </div>
          )}
          <button className="boton primario" onClick={importar} disabled={!listo}>
            <Upload size={16} /> Guardar {porGuardar} cumpleaños
          </button>
        </section>
      )}
    </div>
  );
}
