import { describe, expect, it } from 'vitest';
import type { Hoja } from '../finanzas/importar/leerArchivo';
import { mismosQue, nombresParecidos, posiblesDuplicados, registradoPor, unirRegistros, type Cumple } from './datos';
import { arreglarNombre, decidirAcciones, decisionInicial, filaEncabezadoCumples, marcarRepetidos, mesDeHoja, parsearCumple, procesarCumples, resolverDuplicado, sugerirMapeoCumples, type Duplicado } from './importarDatos';

const A = 2026;

describe('parsearCumple', () => {
  it('entiende los formatos comunes', () => {
    expect(parsearCumple('15/03/1985', A)).toEqual({ dia: 15, mes: 3, anio: 1985 });
    expect(parsearCumple('15/03', A)).toEqual({ dia: 15, mes: 3, anio: null });
    expect(parsearCumple('03/25/1990', A)).toEqual({ dia: 25, mes: 3, anio: 1990 });
    expect(parsearCumple('15 de marzo', A)).toEqual({ dia: 15, mes: 3, anio: null });
    expect(parsearCumple('15-mar-85', A)).toEqual({ dia: 15, mes: 3, anio: 1985 });
    expect(parsearCumple('Marzo 15', A)).toEqual({ dia: 15, mes: 3, anio: null });
    expect(parsearCumple('1985-03-15', A)).toEqual({ dia: 15, mes: 3, anio: 1985 });
    expect(parsearCumple('29/02', A)).toEqual({ dia: 29, mes: 2, anio: null });
  });
  it('fechas de Excel: el año en curso es el que Excel pone solo', () => {
    expect(parsearCumple(new Date(Date.UTC(1979, 6, 4)), A)).toEqual({ dia: 4, mes: 7, anio: 1979 });
    expect(parsearCumple(new Date(Date.UTC(2026, 6, 4)), A)).toEqual({ dia: 4, mes: 7, anio: null });
    expect(parsearCumple(31121, A)).toEqual({ dia: 15, mes: 3, anio: 1985 });
  });
  it('rechaza lo que no es fecha', () => {
    expect(parsearCumple('31/02', A)).toBeNull();
    expect(parsearCumple('pendiente', A)).toBeNull();
    expect(parsearCumple('', A)).toBeNull();
  });
});

describe('procesarCumples', () => {
  it('lista con títulos de mes, apellido aparte y columnas Día', () => {
    const hoja: Hoja = {
      nombre: 'Cumpleaños 2026',
      filas: [
        ['LISTA DE CUMPLEAÑOS'],
        ['Nombre', 'Apellido', 'Día', 'Celular', 'Tipo'],
        ['ENERO'],
        ['JUAN', 'PÉREZ', 5, '6123-4567', 'Adulto'],
        ['Sofía', 'Pérez', '12', '', 'Hija'],
        ['FEBRERO'],
        ['Ana', 'Gómez', 'pendiente', '', ''],
        ['Ana', 'Ríos', 20, '', ''],
      ],
    };
    const fe = filaEncabezadoCumples(hoja);
    expect(fe).toBe(1);
    const filas = procesarCumples(hoja, fe, sugerirMapeoCumples(hoja.filas[fe].map(String)), null, A);
    expect(filas.map((f) => [f.nombre, f.dia, f.mes, f.parentesco, f.omitida || ''])).toEqual([
      ['Juan Pérez', 5, 1, 'titular', ''],
      ['Sofía Pérez', 12, 1, 'hijo', ''],
      ['Ana Gómez', 0, 0, null, 'No se entiende la fecha “pendiente”'],
      ['Ana Ríos', 20, 2, null, ''],
    ]);
    expect(filas[0].telefono).toBe('61234567');
  });

  it('marca repetidos y reconoce hojas por mes', () => {
    expect(mesDeHoja('03 - Marzo')).toBe(3);
    expect(mesDeHoja('Hoja1')).toBeNull();
    const hoja: Hoja = { nombre: 'x', filas: [['Nombre', 'Fecha de nacimiento'], ['Ana', '01/02'], ['ana', '1/2']] };
    const filas = marcarRepetidos(procesarCumples(hoja, 0, { nombre: 0, fecha: 1 }, null, A));
    expect(filas[1].repetida).toBe(true);
    expect(filas[1].omitida).toBeUndefined();
  });

  it('arreglarNombre solo cambia lo que está todo en mayúsculas', () => {
    expect(arreglarNombre('MARÍA DE LOS ÁNGELES')).toBe('María De Los Ángeles');
    expect(arreglarNombre('María de los Ángeles')).toBe('María de los Ángeles');
    expect(arreglarNombre('TIA MARCELA')).toBe('Tía Marcela');
    expect(arreglarNombre('TIO ANDRES')).toBe('Tío Andres');
  });
});

describe('decidirAcciones', () => {
  const base: Omit<Cumple, 'id' | 'nombre' | 'dia' | 'mes'> = { parentesco: 'titular', origen: 'link', autorizaFoto: true, creado: '' };
  it('nuevo, ya registrado por link (completa lo que falta), y volver a subir el mismo Excel actualiza', async () => {
    const hoja: Hoja = { nombre: 'x', filas: [['Nombre', 'Fecha', 'WhatsApp'], ['Luis Mora', '10/10', '61112222'], ['Eva Paz', '3/4', ''], ['Leo Paz', '7/7', '']] };
    const filas = procesarCumples(hoja, 0, { nombre: 0, fecha: 1, telefono: 2 }, null, A);
    const primera = await decidirAcciones(filas, [
      { ...base, id: 'l1', nombre: 'luis mora', dia: 10, mes: 10 },
      { ...base, id: 'l2', nombre: 'Eva Paz', dia: 3, mes: 5 },
    ]);
    // Mismo nombre y fecha que alguien del link: posible duplicado; por defecto se une y se completa el WhatsApp.
    const luis = primera[0] as Duplicado;
    expect(luis).toMatchObject({ tipo: 'duplicado', id: 'l1', motivo: 'misma-fecha', campos: ['WhatsApp'] });
    expect(resolverDuplicado(luis, decisionInicial(luis))).toEqual({ tipo: 'completar', id: 'l1', campos: ['WhatsApp'] });
    expect(resolverDuplicado(luis, 'separar')).toEqual({ tipo: 'nuevo', id: luis.idNuevo, distintoDe: 'l1' });
    expect(resolverDuplicado(luis, 'omitir').tipo).toBe('existe');
    // Mismo nombre con otra fecha: por defecto se omite; se puede corregir la fecha o agregar como otra persona.
    const eva = primera[1] as Duplicado;
    expect(eva).toMatchObject({ tipo: 'duplicado', id: 'l2', motivo: 'otra-fecha' });
    expect(resolverDuplicado(eva, decisionInicial(eva)).tipo).toBe('existe');
    expect(resolverDuplicado(eva, 'unir')).toEqual({ tipo: 'actualizar', id: 'l2' });
    expect(primera[2]?.tipo).toBe('nuevo');
    const idLeo = primera[2]!.id;
    const segunda = await decidirAcciones(filas, [{ ...base, id: idLeo, nombre: 'Leo Paz', dia: 7, mes: 6, origen: 'excel', importacion: { archivo: 'a', hoja: 'x', fecha: '' } }]);
    expect(segunda[2]).toEqual({ tipo: 'actualizar', id: idLeo });
  });

  it('volver a subir la lista actualizada no duplica ni vuelve a preguntar', async () => {
    const hoja: Hoja = { nombre: 'x', filas: [['Nombre', 'Fecha'], ['Ana Ríos', '1/2'], ['ana rios', '01/02'], ['Juan', '5/5']] };
    const filas = marcarRepetidos(procesarCumples(hoja, 0, { nombre: 0, fecha: 1 }, null, A));
    const primera = await decidirAcciones(filas, []);
    expect(primera.map((a) => a?.tipo)).toEqual(['nuevo', 'duplicado', 'nuevo']);
    const rep = primera[1] as Duplicado;
    expect(rep.motivo).toBe('en-excel');
    expect(decisionInicial(rep)).toBe('omitir');
    // Se eligió "son personas diferentes": al volver a subir el mismo archivo, las dos Anas se actualizan, no se duplican.
    const imp = { archivo: 'a', hoja: 'x', fecha: '' };
    const guardados: Cumple[] = [
      { ...base, id: primera[0]!.id, nombre: 'Ana Ríos', dia: 1, mes: 2, origen: 'excel', importacion: imp },
      { ...base, id: rep.idNuevo, nombre: filas[1].nombre, dia: 1, mes: 2, origen: 'excel', importacion: imp, distintos: [primera[0]!.id] },
      { ...base, id: primera[2]!.id, nombre: 'Juan', dia: 5, mes: 5, origen: 'excel', importacion: imp },
    ];
    const segunda = await decidirAcciones(filas, guardados);
    expect(segunda.map((a) => a?.tipo)).toEqual(['existe', 'existe', 'existe']);
    expect(segunda.map((a) => a?.id)).toEqual(guardados.map((c) => c.id));
  });
});

describe('duplicados en los registros', () => {
  const base: Omit<Cumple, 'id' | 'nombre' | 'dia' | 'mes'> = { parentesco: 'titular', origen: 'link', autorizaFoto: true, creado: '2026-01-01' };
  it('avisa del mismo nombre con la misma fecha, salvo que se haya marcado que son personas diferentes', () => {
    const a: Cumple = { ...base, id: 'a', nombre: 'Hna. María Gómez', dia: 3, mes: 4, foto: 'f.jpg' };
    const b: Cumple = { ...base, id: 'b', nombre: 'MARIA GOMEZ', dia: 3, mes: 4, telefono: '6123', origen: 'excel', creado: '2026-02-01' };
    const c: Cumple = { ...base, id: 'c', nombre: 'María Gómez', dia: 9, mes: 9 };
    expect(posiblesDuplicados([a, b, c]).map((g) => g.map((x) => x.id))).toEqual([['a', 'b']]);
    expect(posiblesDuplicados([a, { ...b, distintos: ['a'] }, c])).toEqual([]);
    expect(mismosQue([a, b, c], { nombre: 'maría gómez', dia: 3, mes: 4 }).map((x) => x.id)).toEqual(['a', 'b']);
    const { queda, sobra } = unirRegistros(b, a);
    expect([queda.id, sobra.id]).toEqual(['a', 'b']);
    expect(queda).toMatchObject({ foto: 'f.jpg', telefono: '6123' });
  });
});

describe('sinTitulo', () => {
  it('quita hermano/hermana del nombre', async () => {
    const { sinTitulo } = await import('./importarDatos');
    expect(sinTitulo('Hna. María Gómez')).toBe('María Gómez');
    expect(sinTitulo('Hermano Luis Mora')).toBe('Luis Mora');
    expect(sinTitulo('Hernán Pérez')).toBe('Hernán Pérez');
  });
});

describe('nombreDeSaludo', () => {
  it('usa el primer nombre, o el tratamiento con el nombre', async () => {
    const { nombreDeSaludo } = await import('./datos');
    expect(nombreDeSaludo('Ana Paula Ríos')).toBe('Ana');
    expect(nombreDeSaludo('Tía Marcela')).toBe('Tía Marcela');
    expect(nombreDeSaludo('Pastora Eliza')).toBe('Pastora Eliza');
    expect(nombreDeSaludo('Pastor')).toBe('Pastor');
  });
});

describe('nombres escritos distinto en la lista actualizada', () => {
  const base: Omit<Cumple, 'id' | 'nombre' | 'dia' | 'mes'> = { parentesco: 'titular', origen: 'excel', autorizaFoto: true, creado: '2026-01-01' };
  it('reconoce el mismo nombre con o sin segundo apellido, tilde, "Hna." u error de dedo', () => {
    expect(nombresParecidos('María Gómez', 'Maria Jose Gomez Perez')).toBe(true);
    expect(nombresParecidos('Hna. Ana Ríos', 'ana rios')).toBe(true);
    expect(nombresParecidos('Luis Rodriguez', 'Luis Rodrigues')).toBe(true);
    expect(nombresParecidos('Gómez María', 'María Gómez')).toBe(true);
    expect(nombresParecidos('Ana', 'Ana Castillo')).toBe(true);
    expect(nombresParecidos('Ana Ríos', 'Ana Castillo')).toBe(false);
    expect(nombresParecidos('Juan Pérez', 'Juana Pérez')).toBe(false);
    expect(nombresParecidos('Castillo', 'Ana Castillo')).toBe(false);
  });

  it('no duplica a quien en el Excel nuevo viene con el nombre escrito distinto', async () => {
    const imp = { archivo: 'a', hoja: 'x', fecha: '' };
    const guardados: Cumple[] = [
      { ...base, id: 'imp-1', nombre: 'Maria Gomez', dia: 3, mes: 4, importacion: imp },
      { ...base, id: 'l1', nombre: 'Hna. Rosa Díaz', dia: 7, mes: 7, origen: 'link', telefono: '' },
    ];
    const hoja: Hoja = { nombre: 'x', filas: [['Nombre', 'Fecha', 'WhatsApp'], ['María José Gómez', '3/4', ''], ['Rosa Díaz', '7/7', '6000-1111'], ['Rosa Díaz', '9/9', '']] };
    const filas = marcarRepetidos(procesarCumples(hoja, 0, { nombre: 0, fecha: 1, telefono: 2 }, null, A));
    const acc = await decidirAcciones(filas, guardados);
    // María: misma fecha y nombre parecido → se pregunta, y por defecto se une (queda el nombre del Excel).
    const maria = acc[0] as Duplicado;
    expect(maria).toMatchObject({ tipo: 'duplicado', id: 'imp-1', motivo: 'nombre-parecido' });
    expect(resolverDuplicado(maria, decisionInicial(maria))).toEqual({ tipo: 'actualizar', id: 'imp-1' });
    // Rosa: con "Hna." en la app y sin él en el Excel es el mismo nombre.
    expect(acc[1]).toMatchObject({ tipo: 'duplicado', id: 'l1', motivo: 'misma-fecha', campos: ['WhatsApp'] });
    // Otra Rosa Díaz con otra fecha: es otra persona, se agrega.
    expect(acc[2]?.tipo).toBe('nuevo');
  });

  it('en Registros agrupa los de la misma fecha con el nombre parecido', () => {
    const a: Cumple = { ...base, id: 'a', nombre: 'Maria Gomez', dia: 3, mes: 4 };
    const b: Cumple = { ...base, id: 'b', nombre: 'María José Gómez', dia: 3, mes: 4 };
    const c: Cumple = { ...base, id: 'c', nombre: 'Pedro Gómez', dia: 3, mes: 4 };
    expect(posiblesDuplicados([a, b, c]).map((g) => g.map((x) => x.id))).toEqual([['a', 'b']]);
    expect(mismosQue([a, c], { nombre: 'María José Gómez', dia: 3, mes: 4 }).map((x) => x.id)).toEqual(['a']);
  });
});

describe('registrado por', () => {
  it('muestra el rol de quien lo agregó a mano', () => {
    expect(registradoPor({ origen: 'manual', autor: { uid: 'u', nombre: 'Ana', rol: 'lider' } })).toBe('Líder');
    expect(registradoPor({ origen: 'manual', autor: { uid: 'u', nombre: 'Eva', rol: 'superadmin' } })).toBe('Pastor');
    expect(registradoPor({ origen: 'manual' })).toBe('Equipo');
    expect(registradoPor({ origen: 'excel' })).toBe('Excel');
  });
});
