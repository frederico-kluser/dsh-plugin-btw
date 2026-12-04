// src/index.ts
/**
* METADE HOST do `dsh-btw-sidecar`.
*
* Esqueleto inerte (F0-04): o serviço Cordis `ctx.btw` (`BtwSidecarService`)
* nasce na F2-01/F1-07. O entry exporta `name` + `apply` porque o DSH aceita
* tanto um objeto de plugin clássico quanto um default class; a F2-01 troca
* isto por `export default class BtwSidecarService extends TypertRemoteService`.
*
* ADR-02: plugin dual Host + Client, gatilho de cliente + Typert Remote em
* stream — nunca um comando Host (gravaria `command/run`/`command/done`).
*/
const name = "dsh-btw-sidecar";
/** Aplicação do plugin (inerte até a F1-07). */
function apply() {}

export { apply, name };