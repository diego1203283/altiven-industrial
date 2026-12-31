// Señales del PLC con nombre, como en TIA Portal. Sin DOM ni conexiones.
//
// Altiven nunca escribe en el PLC: solo lee. Una señal sirve para que un paso espere un valor
// (paso.control = { tipo: 'plc', dispositivo: <nombre>, esperado, avanzaSolo? }). Quien la lee
// es la pasarela (integraciones/), con la configuración que arma pasarelaDesde().
//
// estacion.plc = {
//   protocolo: 's7' | 'modbus', host, puerto?, rack?, slot?, unidad?, ordenPalabras?: 'ABCD' | 'CDAB',
//   senales: [{ nombre, direccion, comentario? }],
// }
//
// Direcciones, iguales a las de TIA (S7) y a las de Aura Map (Modbus):
//   S7      DB1.DBX0.3 (Bool) · DB1.DBB4 (Byte) · DB1.DBW10 (Int) · DB1.DBD2:F (Real) · DB1.DBD20:D (DInt)
//           M0.0 · MB1 · MW2 · MD4:F · I0.0 / E0.0 (entradas) · Q0.0 / A0.0 (salidas). El «%» de TIA se acepta.
//   Modbus  C10 (bobina) · DI3 (entrada discreta) · R100 (registro) · IR5 (registro de entrada)
//           · R100:F (Real en R100 y R101) · R100:D (DInt). Se cuenta desde 0.

const NOMBRE = /^[\p{L}_][\p{L}\p{N}_.-]{0,59}$/u;
const AREAS = { DB: 'DB', M: 'M', I: 'I', E: 'I', Q: 'Q', A: 'Q' };
const TAMANO = { X: 'bool', B: 'uint8', W: 'int16', D: 'uint32' };
const SUFIJO = { F: 'float32', D: 'int32' };
const MODBUS = { C: 'bobina', DI: 'entrada_discreta', R: 'retencion', IR: 'entrada' };
export const TEXTO_FORMATO = { bool: 'Bool (0 o 1)', uint8: 'Byte', int16: 'Int', uint32: 'DWord', float32: 'Real', int32: 'DInt' };

// Dirección escrita por la persona -> { protocolo, area, ... , formato } o { error }.
export function leerDireccion(texto) {
  const s = String(texto ?? '').trim().toUpperCase().replace(/^%/, '').replace(/\s+/g, '');
  if (!s) return { error: 'Falta la dirección' };
  const [base, suf, sobra] = s.split(':');
  if (sobra !== undefined || (suf !== undefined && !SUFIJO[suf])) return { error: 'Después de «:» solo va F (Real) o D (DInt)' };
  let m = /^DB(\d{1,5})\.DB([XBWD])(\d{1,5})(?:\.(\d))?$/.exec(base);
  if (m) return s7('DB', Number(m[1]), m[2], Number(m[3]), m[4], suf);
  m = /^([MIEQA])([XBWD]?)(\d{1,5})(?:\.(\d))?$/.exec(base);
  if (m) return s7(AREAS[m[1]], 0, m[2] || (m[4] !== undefined ? 'X' : ''), Number(m[3]), m[4], suf);
  m = /^(C|DI|IR|R)(\d{1,5})$/.exec(base);
  if (m) {
    const funcion = MODBUS[m[1]];
    const bits = m[1] === 'C' || m[1] === 'DI';
    if (Number(m[2]) > 65535) return { error: 'La dirección Modbus va de 0 a 65535' };
    if (bits && suf) return { error: 'Una bobina o entrada discreta es un bit: no lleva :F ni :D' };
    return { protocolo: 'modbus', funcion, direccion: Number(m[2]), formato: bits ? 'bool' : (SUFIJO[suf] ?? 'int16') };
  }
  return { error: `No entiendo «${texto}». Ejemplos: DB1.DBX0.0, DB1.DBW10, DB1.DBD2:F, M0.0, R100` };
}

function s7(area, db, t, byte, bit, suf) {
  if (!t) return { error: 'Falta el tamaño: X (bit, con .0 a .7), B, W o D' };
  if ((t === 'X') !== (bit !== undefined)) return { error: t === 'X' ? 'Un bit lleva su número: .0 a .7' : 'Solo un bit (X) lleva «.número»' };
  if (bit !== undefined && Number(bit) > 7) return { error: 'El bit va de 0 a 7' };
  if (suf && t !== 'D') return { error: ':F y :D solo van con D (4 bytes)' };
  if (area === 'DB' && db < 1) return { error: 'El número de DB empieza en 1' };
  return { protocolo: 's7', area, ...(area === 'DB' && { db }), byte, ...(bit !== undefined && { bit: Number(bit) }), formato: SUFIJO[suf] ?? TAMANO[t] };
}

// Para mostrar junto a la señal: «Bool · DB1, byte 0, bit 3».
export function describir(texto) {
  const d = leerDireccion(texto);
  if (d.error) return d.error;
  if (d.protocolo === 'modbus') return `${TEXTO_FORMATO[d.formato]} · Modbus ${d.funcion.replace('_', ' ')} ${d.direccion}`;
  const donde = { DB: `DB${d.db}`, M: 'marcas', I: 'entradas', Q: 'salidas' }[d.area];
  return `${TEXTO_FORMATO[d.formato]} · ${donde}, byte ${d.byte}${d.bit !== undefined ? `, bit ${d.bit}` : ''}`;
}

export const plcDe = (project) => project.estacion?.plc ?? null;
export const senalesDe = (project) => plcDe(project)?.senales ?? [];
export const senal = (project, nombre) => senalesDe(project).find((s) => s.nombre === nombre) ?? null;

// Un paso que espera un estado del PLC: una lectura distinta es «todavía no», no un error.
export const esEsperaPlc = (control) => control?.tipo === 'plc' && control.avanzaSolo === true;

// Problemas de la tabla y de los pasos que la usan, en palabras para la persona.
export function problemasPlc(project) {
  const plc = plcDe(project);
  if (!plc) return [];
  const out = [];
  if (!['s7', 'modbus'].includes(plc.protocolo)) out.push('PLC: el protocolo debe ser S7 o Modbus');
  if (!Array.isArray(plc.senales)) return [...out, 'PLC: la lista de señales no es válida'];
  const vistos = new Set();
  for (const s of plc.senales) {
    if (!NOMBRE.test(s?.nombre ?? '')) out.push(`PLC: «${s?.nombre ?? ''}» no sirve como nombre (letras, números, _ . -; empieza con letra)`);
    else if (vistos.has(s.nombre)) out.push(`PLC: hay dos señales «${s.nombre}»`);
    vistos.add(s?.nombre);
    const d = leerDireccion(s?.direccion);
    if (d.error) out.push(`PLC: «${s?.nombre}»: ${d.error}`);
    else if (d.protocolo !== plc.protocolo) out.push(`PLC: «${s.nombre}» es una dirección ${d.protocolo === 's7' ? 'S7' : 'Modbus'} y el PLC es ${plc.protocolo === 's7' ? 'S7' : 'Modbus'}`);
  }
  project.secuencia.pasos.forEach((p, i) => {
    if (p.control?.tipo === 'plc' && !vistos.has(p.control.dispositivo)) out.push(`Paso ${i + 1}: espera la señal «${p.control.dispositivo}», que no está en la tabla del PLC`);
  });
  return out;
}

// ---------- Importar ----------

// Fuente externa de un DB de TIA (.db, «Generar fuente a partir de bloques») -> señales.
// Calcula los offsets como TIA en un DB SIN acceso optimizado. Hasta el primer tipo que no sabe.
const BYTES = { BYTE: 1, USINT: 1, SINT: 1, CHAR: 1, INT: 2, UINT: 2, WORD: 2, DINT: 4, UDINT: 4, DWORD: 4, REAL: 4, TIME: 4 };
const LETRA = { 1: 'B', 2: 'W', 4: 'D' };
const SUF_TIA = { REAL: ':F', DINT: ':D', TIME: ':D' };

export function leerFuenteTia(texto, db = 1) {
  if (!Number.isInteger(db) || db < 1) throw new Error('El número de DB empieza en 1');
  if (/S7_Optimized_Access\s*:=\s*'TRUE'/i.test(texto)) throw new Error('El DB tiene «acceso optimizado»: sus variables no tienen dirección fija. Desmárcalo en TIA y vuelve a generar la fuente.');
  const cuerpo = /\bSTRUCT\b([\s\S]*?)\bEND_STRUCT\b/i.exec(texto);
  if (!/DATA_BLOCK/i.test(texto) || !cuerpo) throw new Error('No parece la fuente de un DB de TIA (falta DATA_BLOCK … STRUCT … END_STRUCT)');
  const senales = [];
  const avisos = [];
  let byte = 0;
  let bit = 0; // siguiente bit libre dentro de `byte`, si se están empacando Bool
  for (const linea of cuerpo[1].split(/\r?\n/)) {
    const sin = linea.replace(/\/\/.*$/, '').trim();
    if (!sin) continue;
    const m = /^"?([\p{L}_][\p{L}\p{N}_]*)"?\s*(?:\{[^}]*\})?\s*:\s*([A-Za-z_]+)\s*(?::=[^;]*)?;$/u.exec(sin);
    const tipo = m?.[2].toUpperCase();
    if (!m || (tipo !== 'BOOL' && !BYTES[tipo])) {
      avisos.push(`Se importó hasta antes de «${sin.slice(0, 60)}»: ese tipo no tiene dirección calculable aquí. Agrega el resto a mano.`);
      break;
    }
    const comentario = (/\/\/\s*(.*)$/.exec(linea)?.[1] ?? '').trim().slice(0, 120);
    if (tipo === 'BOOL') {
      senales.push({ nombre: m[1], direccion: `DB${db}.DBX${byte}.${bit}`, ...(comentario && { comentario }) });
      bit += 1;
      if (bit === 8) [byte, bit] = [byte + 1, 0];
      continue;
    }
    if (bit) [byte, bit] = [byte + 1, 0];
    const n = BYTES[tipo];
    if (n > 1 && byte % 2) byte += 1; // lo de 2 y 4 bytes empieza en byte par
    senales.push({ nombre: m[1], direccion: `DB${db}.DB${LETRA[n]}${byte}${SUF_TIA[tipo] ?? ''}`, ...(comentario && { comentario }) });
    byte += n;
  }
  return { senales, avisos };
}

// CSV propio (nombre;direccion;comentario) o tabla de variables exportada de TIA
// (Name / Logical Address / Comment). Separador , ; o tabulador.
export function leerCsvSenales(texto) {
  const lineas = texto.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lineas.length) throw new Error('El archivo está vacío');
  const sep = [';', '\t', ','].sort((a, b) => lineas[0].split(b).length - lineas[0].split(a).length)[0];
  const celdas = (l) => l.split(sep).map((c) => c.trim().replace(/^"(.*)"$/, '$1'));
  const cab = celdas(lineas[0]).map((c) => c.toLowerCase());
  const col = (...nombres) => cab.findIndex((c) => nombres.includes(c));
  let [n, d, c] = [col('nombre', 'name'), col('direccion', 'dirección', 'logical address', 'address'), col('comentario', 'comment')];
  const conCabecera = n >= 0 && d >= 0;
  if (!conCabecera) [n, d, c] = [0, 1, 2];
  return (conCabecera ? lineas.slice(1) : lineas).map((l) => {
    const x = celdas(l);
    return { nombre: x[n] ?? '', direccion: x[d] ?? '', ...(x[c] && { comentario: x[c].slice(0, 120) }) };
  });
}

// Agrega señales a la tabla. Una con el mismo nombre se actualiza. { agregadas, cambiadas }.
export function agregarSenales(project, nuevas, protocolo) {
  const plc = (project.estacion.plc ??= { protocolo, host: '', senales: [] });
  let agregadas = 0;
  let cambiadas = 0;
  for (const s of nuevas) {
    const previa = plc.senales.find((x) => x.nombre === s.nombre);
    if (!previa) {
      plc.senales.push({ ...s });
      agregadas++;
    } else if (previa.direccion !== s.direccion || previa.comentario !== s.comentario) {
      Object.assign(previa, s);
      cambiadas++;
    }
  }
  return { agregadas, cambiadas };
}

// ---------- Pasos ----------

export const textoDe = (s) => s.comentario?.replace(/^(DB[XBWD]|[MIQ][BWD]?)\d+(\.\d)?\s+/i, '').replace(/\b(app|plc)\s*->\s*(app|plc)\b/gi, '').replace(/\s+/g, ' ').trim() || s.nombre;

// Control de un paso que espera que `nombre` valga `esperado`.
export const esperar = (nombre, esperado = '1', avanzaSolo = true) => ({ tipo: 'plc', dispositivo: nombre, esperado: String(esperado), ...(avanzaSolo && { avanzaSolo: true }) });

// Plan de pasos sin tocar el proyecto. modo:
//   'senales': un paso por señal; termina cuando la señal vale `valor` (por defecto 1).
//   'numero':  el PLC lleva el número de paso en `senal` (como «Paso» en Aura Map). El paso k se
//              muestra mientras vale valores[k] y termina cuando el PLC pasa al siguiente; el
//              último, cuando vuelve a `alTerminar`.
export function planDePasos(project, opciones) {
  if (opciones.modo === 'senales') {
    const elegidas = opciones.senales.map((n) => senal(project, n));
    if (!elegidas.length || elegidas.includes(null)) throw new Error('Elige al menos una señal de la tabla');
    const valor = String(opciones.valor ?? '1').trim() || '1';
    return elegidas.map((s) => ({ texto: textoDe(s), control: esperar(s.nombre, valor), explica: `Avanza cuando ${s.nombre} = ${valor}` }));
  }
  const s = senal(project, opciones.senal);
  if (!s) throw new Error('Elige la señal que lleva el número de paso');
  if (leerDireccion(s.direccion).formato === 'bool') throw new Error(`«${s.nombre}» es un bit; el número de paso va en un Int`);
  const valores = (opciones.valores ?? []).map((v) => String(v).trim());
  if (!valores.length || valores.some((v) => !/^-?\d+$/.test(v)) || new Set(valores).size !== valores.length) throw new Error('Escribe los números de paso, distintos, por ejemplo 1-5 o 10,20,30');
  const fin = String(opciones.alTerminar ?? '0').trim();
  if (!/^-?\d+$/.test(fin) || fin === valores.at(-1)) throw new Error('El valor al terminar debe ser un número distinto del último paso');
  return valores.map((v, i) => {
    const sigue = valores[i + 1] ?? fin;
    return { texto: `Paso ${v} del PLC`, control: esperar(s.nombre, sigue), explica: `Se muestra con ${s.nombre} = ${v}; avanza cuando el PLC pone ${sigue}` };
  });
}

// «1-5», «10,20,30» o «1-3,7» -> ['1','2','3','7']
export function leerValores(texto) {
  const out = [];
  for (const parte of String(texto).split(/[,;\s]+/).filter(Boolean)) {
    const r = /^(-?\d+)-(-?\d+)$/.exec(parte);
    if (!r) out.push(parte);
    else for (let v = Number(r[1]); v <= Number(r[2]) && out.length <= 200; v++) out.push(String(v));
  }
  return out;
}

// ---------- Pasarela ----------

// Fuente de la pasarela (integraciones/) con las señales que usan los pasos. Viene deshabilitada:
// alguien revisa la dirección del PLC y la habilita.
export function pasarelaDesde(project, { estacionId = 'mesa-1', central = 'http://localhost:8650' } = {}) {
  const plc = plcDe(project);
  if (!plc) throw new Error('Primero agrega las señales del PLC');
  const problema = problemasPlc(project)[0];
  if (problema) throw new Error(problema);
  const usadas = new Set(project.secuencia.pasos.filter((p) => p.control?.tipo === 'plc').map((p) => p.control.dispositivo));
  if (!usadas.size) throw new Error('Ningún paso espera una señal del PLC todavía');
  const s7 = plc.protocolo === 's7';
  const senales = senalesDe(project).filter((s) => usadas.has(s.nombre)).map((s) => {
    const { protocolo, ...d } = leerDireccion(s.direccion);
    if (s7) return { tipo: 'plc', dispositivo: s.nombre, ...d };
    const { formato, ...resto } = d;
    return { tipo: 'plc', dispositivo: s.nombre, ...resto, ...(formato !== 'bool' && { formato }), ...(plc.ordenPalabras === 'CDAB' && formato.endsWith('32') && { palabra_baja_primero: true }) };
  });
  const fuente = {
    nombre: 'plc', tipo: s7 ? 's7' : 'modbus_tcp', habilitado: false, simulado: false, host: plc.host || 'IP-DEL-PLC',
    ...(plc.puerto && { puerto: plc.puerto }),
    ...(s7 ? { rack: plc.rack ?? 0, slot: plc.slot ?? 1 } : { unidad: plc.unidad ?? 1 }),
    senales,
  };
  return { habilitado: false, central: { url: central, estacion: estacionId }, fuentes: [fuente] };
}
