// Variantes de un producto: una misma secuencia con pasos que solo aplican a algunas.
//
// secuencia.variantes: [{ id, nombre }]   (opcional; sin ella hay una sola variante)
// paso.variantes:      [id, …]            (opcional; sin él el paso aplica a todas)

export const variantsOf = (project) => project.secuencia.variantes ?? [];

export const appliesTo = (step, variant) => !variant || !step.variantes?.length || step.variantes.includes(variant);

// Copia del proyecto con solo los pasos de esa variante. Sin variante devuelve el mismo
// proyecto. Los identificadores de paso no cambian, así que el registro sigue siendo legible.
export function forVariant(project, variant) {
  if (!variant) return project;
  const copy = structuredClone(project);
  copy.secuencia.pasos = copy.secuencia.pasos.filter((s) => appliesTo(s, variant));
  return copy;
}

export function variantProblems(project) {
  const list = variantsOf(project);
  const problems = [];
  const ids = list.map((v) => v.id);
  for (const id of ids.filter((id, i) => ids.indexOf(id) !== i)) problems.push(`Hay dos variantes con el identificador «${id}»`);
  for (const v of list) {
    if (!v.nombre) problems.push(`La variante «${v.id}» no tiene nombre`);
    if (!project.secuencia.pasos.some((s) => appliesTo(s, v.id))) problems.push(`La variante «${v.nombre || v.id}» no tiene pasos`);
  }
  for (const [i, s] of project.secuencia.pasos.entries()) {
    for (const id of s.variantes ?? []) if (!ids.includes(id)) problems.push(`Paso ${i + 1}: usa la variante «${id}», que no existe`);
  }
  return problems;
}
