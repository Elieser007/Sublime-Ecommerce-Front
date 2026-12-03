import { describe, it, expect } from 'vitest';
import {
  activeTiers,
  canonicalValueIds,
  configurationKey,
  configurationStatus,
  enumerateValueTuples,
  finalPrice,
  formatGs,
  getConfigurationCoverage,
  getCoverage,
  indexConfigurations,
  configurationCards,
  configurationLabels,
  configurationTierPrices,
  configurationTitle,
  explicitTierPrice,
  normalizeExplicitTiers,
  normalizeVolumeModifiers,
  parseStockInput,
  selectedModifier,
  sumModifiers,
  unitPriceForConfiguration,
  unitPriceForTier,
  validateNewVolume,
  validateNewVariety,
  type ProductConfiguration,
} from './attribute-volume-matrix';

const OVERRIDES = [
  { value_id: 'v1', min_quantity: 1, price_modifier: 2000 },
  { value_id: 'v1', min_quantity: 12, price_modifier: 1000 },
  { value_id: 'v2', min_quantity: 1, price_modifier: 0 },
];

describe('selectedModifier (override del tier ?? global)', () => {
  it('usa el override del volumen aplicable', () => {
    expect(selectedModifier('v1', 1, 5000, OVERRIDES)).toBe(2000);
    expect(selectedModifier('v1', 12, 5000, OVERRIDES)).toBe(1000);
  });

  it('cae al global cuando el volumen no tiene override', () => {
    expect(selectedModifier('v1', 24, 5000, OVERRIDES)).toBe(5000);
  });

  it('cae al global cuando la variedad no tiene overrides o el array falta', () => {
    expect(selectedModifier('v-unset', 12, 3000, OVERRIDES)).toBe(3000);
    expect(selectedModifier('v1', 12, 3000, undefined)).toBe(3000);
    expect(selectedModifier('v1', 12, 3000, null)).toBe(3000);
  });

  it('un override 0 explícito gana al global (fallback válido, no hueco)', () => {
    expect(selectedModifier('v2', 1, 5000, OVERRIDES)).toBe(0);
  });

  it('ignora overrides inválidos y globales no finitos', () => {
    expect(selectedModifier('v1', 1, 5000, [{ value_id: 'v1', min_quantity: 1, price_modifier: NaN }])).toBe(5000);
    expect(selectedModifier('v1', 1, 5000, [{ value_id: 'v1', min_quantity: 0, price_modifier: 9 }])).toBe(5000);
    expect(selectedModifier('v1', 1, NaN, undefined)).toBe(0);
  });
});

describe('sumModifiers / unitPriceForTier (matriz variedad × volumen)', () => {
  it('suma el modifier resuelto de cada variedad para el volumen', () => {
    const values = [
      { value_id: 'v1', price_modifier: 5000, volume_modifiers: OVERRIDES },
      { value_id: 'v2', price_modifier: 700, volume_modifiers: OVERRIDES },
    ];
    expect(sumModifiers(values, 12)).toBe(1700);
    expect(sumModifiers(values, 24)).toBe(5700);
  });

  it('unit = max(0, tier.price + Σ mods)', () => {
    const values = [
      { value_id: 'v1', price_modifier: 5000, volume_modifiers: OVERRIDES },
      { value_id: 'v2', price_modifier: 700, volume_modifiers: OVERRIDES },
    ];
    expect(unitPriceForTier(18000, 12, values)).toBe(19700);
    expect(unitPriceForTier(1000, 12, [{ value_id: 'v1', price_modifier: -5000 }])).toBe(0);
  });

  it('items viejos (sin volume_modifiers) computan tier + global', () => {
    expect(unitPriceForTier(17000, 24, [{ value_id: 'v1', price_modifier: 2000 }])).toBe(19000);
  });
});

describe('normalizeVolumeModifiers', () => {
  it('acepta el payload del API y descarta filas inválidas', () => {
    const raw = [
      { value_id: 'v1', min_quantity: 1, price_modifier: 2000 },
      { value_id: 'v1', min_quantity: 0, price_modifier: 1 },
      { value_id: '', min_quantity: 12, price_modifier: 1 },
      { value_id: 'v1', min_quantity: 24, price_modifier: 'x' },
      { value_id: 'v1', min_quantity: '12', price_modifier: '1500' },
      null,
      5,
    ];
    expect(normalizeVolumeModifiers(raw)).toEqual([
      { value_id: 'v1', min_quantity: 1, price_modifier: 2000 },
      { value_id: 'v1', min_quantity: 12, price_modifier: 1500 },
    ]);
  });

  it('degrada a [] con entradas corruptas', () => {
    expect(normalizeVolumeModifiers(undefined)).toEqual([]);
    expect(normalizeVolumeModifiers(null)).toEqual([]);
    expect(normalizeVolumeModifiers('nope')).toEqual([]);
    expect(normalizeVolumeModifiers({})).toEqual([]);
  });

  it('tolera el payload serializado como JSON string', () => {
    expect(normalizeVolumeModifiers('[{"value_id":"v1","min_quantity":12,"price_modifier":1000}]')).toEqual([
      { value_id: 'v1', min_quantity: 12, price_modifier: 1000 },
    ]);
  });
});

describe('attribute-volume-matrix (artboard 02)', () => {
  it('final = tier + modifier, clamp ≥ 0', () => {
    expect(finalPrice(18000, 2000)).toBe(20000);
    expect(finalPrice(17000, 0)).toBe(17000);
    expect(finalPrice(1000, -2000)).toBe(0);
    expect(finalPrice(NaN, 500)).toBe(500);
  });

  it('filtra tiers inactivos y ordena por cantidad', () => {
    const tiers = activeTiers([
      { id: 'c', min_quantity: 24, price: 17000, is_active: 1 },
      { id: 'a', min_quantity: 1, price: 20000, is_active: 1 },
      { id: 'x', min_quantity: 12, price: 18000, is_active: 0 },
    ]);
    expect(tiers.map((t) => t.min_quantity)).toEqual([1, 24]);
  });

  it('sin dependencias la cobertura es el producto cartesiano completo', () => {
    const cov = getCoverage(
      [
        { id: 'a', min_quantity: 1, price: 20000 },
        { id: 'b', min_quantity: 12, price: 18000 },
      ],
      [
        { id: 'v1', label: 'Normal', price_modifier: 0 },
        { id: 'v2', label: 'Frutal', price_modifier: 2000 },
      ],
    );
    // Un solo módulo sin dependencias: cada valor es una tupla declarada.
    expect(cov).toMatchObject({ total: 2, ok: 2, missing: 0, undeclared: [] });
  });

  it('cobertura marca hueco si faltan tiers o valores', () => {
    expect(getCoverage([], [{ id: 'v1', label: 'X', price_modifier: 0 }]).missing).toBe(0);
    expect(getCoverage([], [{ id: 'v1', label: 'X', price_modifier: 0 }]).hasTiers).toBe(false);
    expect(getCoverage([{ id: 'a', min_quantity: 1, price: 1 }], []).hasValues).toBe(false);
  });

  it('cobertura = tuplas declaradas vs producto cartesiano de valores asignados', () => {
    const values = [
      { id: 'frutal', label: 'Frutal', price_modifier: 0, module_id: 'm-sabor', module_name: 'Sabor' },
      { id: 'natural', label: 'Natural', price_modifier: 0, module_id: 'm-sabor', module_name: 'Sabor' },
      { id: 'chico', label: 'Chico', price_modifier: 0, module_id: 'm-tam', module_name: 'Tamaño' },
      { id: 'grande', label: 'Grande', price_modifier: 0, module_id: 'm-tam', module_name: 'Tamaño' },
    ];
    // Solo se declara "Frutal → Grande" en Tamaño.
    const deps = [
      { parent_module_id: 'm-sabor', parent_value_id: 'frutal', child_module_id: 'm-tam', child_value_id: 'grande' },
    ];
    const cov = getCoverage([{ id: 'a', min_quantity: 1, price: 1 }], values, deps);

    // Frutal queda limitado a Grande; Natural no tiene filas → no restringe.
    expect(cov).toMatchObject({ total: 4, ok: 3, missing: 1, hasTiers: true, hasValues: true });
    expect(cov.undeclared).toEqual(['Sabor: Frutal + Tamaño: Chico']);
  });

  it('una fila comodín (child_value_id NULL) ya no declara nada (mundo cerrado)', () => {
    const values = [
      { id: 'frutal', label: 'Frutal', price_modifier: 0, module_id: 'm-sabor', module_name: 'Sabor' },
      { id: 'natural', label: 'Natural', price_modifier: 0, module_id: 'm-sabor', module_name: 'Sabor' },
      { id: 'chico', label: 'Chico', price_modifier: 0, module_id: 'm-tam', module_name: 'Tamaño' },
      { id: 'grande', label: 'Grande', price_modifier: 0, module_id: 'm-tam', module_name: 'Tamaño' },
    ];
    const deps = [
      { parent_module_id: 'm-sabor', parent_value_id: 'frutal', child_module_id: 'm-tam', child_value_id: null },
    ];
    const cov = getCoverage([], values, deps);
    // "Natural" no tiene filas: no restringe. "Frutal" tiene solo un comodín:
    // no declara ningún talle, así que ninguna tupla de Frutal es válida.
    expect(cov).toMatchObject({ total: 4, ok: 2, missing: 2 });
  });

  it('las allowlists se combinan con AND entre módulos padre', () => {
    const values = [
      { id: 'a1', label: 'A1', price_modifier: 0, module_id: 'm-a', module_name: 'A' },
      { id: 'b1', label: 'B1', price_modifier: 0, module_id: 'm-b', module_name: 'B' },
      { id: 'b2', label: 'B2', price_modifier: 0, module_id: 'm-b', module_name: 'B' },
      { id: 'c1', label: 'C1', price_modifier: 0, module_id: 'm-c', module_name: 'C' },
      { id: 'c2', label: 'C2', price_modifier: 0, module_id: 'm-c', module_name: 'C' },
    ];
    const deps = [
      { parent_module_id: 'm-a', parent_value_id: 'a1', child_module_id: 'm-b', child_value_id: 'b1' },
      { parent_module_id: 'm-b', parent_value_id: 'b1', child_module_id: 'm-c', child_value_id: 'c1' },
    ];
    const cov = getCoverage([], values, deps);
    // 1 (a) × 2 (b) × 2 (c) = 4; solo a1/b1/c1 cumple ambas allowlists.
    expect(cov).toMatchObject({ total: 4, ok: 1, missing: 3 });
  });

  it('valida nuevo volumen y nueva variedad', () => {
    expect(validateNewVolume(48, 16000)).toBeNull();
    expect(validateNewVolume(0, 100)).not.toBeNull();
    expect(validateNewVolume(12, -5)).not.toBeNull();
    expect(validateNewVariety('Frutal')).toBeNull();
    expect(validateNewVariety('  ')).not.toBeNull();
  });

  it('formatea guaraníes', () => {
    expect(formatGs(18000)).toContain('18.000');
  });

  it('cobertura se mantiene completa con overrides: override vacío = fallback global', () => {
    const cov = getCoverage(
      [
        { id: 'a', min_quantity: 1, price: 20000 },
        { id: 'b', min_quantity: 12, price: 18000 },
      ],
      [
        { id: 'v1', label: 'Normal', price_modifier: 0, volume_modifiers: OVERRIDES },
        { id: 'v2', label: 'Frutal', price_modifier: 5000 },
      ],
    );
    expect(cov).toMatchObject({ total: 2, ok: 2, missing: 0 });
  });

  it('shape anidado del API público (sin value_id) hereda el dueño', () => {
    // Este es el shape real de /variants y del catálogo SSG.
    const nested = [{ min_quantity: 10, price_modifier: 500 }];
    expect(normalizeVolumeModifiers(nested, 'val-frutal')).toEqual([
      { value_id: 'val-frutal', min_quantity: 10, price_modifier: 500 },
    ]);
    expect(selectedModifier('val-frutal', 10, 2000, nested)).toBe(500);
    expect(selectedModifier('val-frutal', 1, 2000, nested)).toBe(2000);
    expect(sumModifiers([{ value_id: 'val-frutal', price_modifier: 2000, volume_modifiers: nested }], 10)).toBe(500);
    expect(unitPriceForTier(54000, 10, [{ value_id: 'val-frutal', price_modifier: 2000, volume_modifiers: nested }])).toBe(54500);
  });

  it('sin dueño las filas sin value_id se descartan (shape admin corrupto)', () => {
    expect(normalizeVolumeModifiers([{ min_quantity: 10, price_modifier: 500 }])).toEqual([]);
  });
});

// ─── F1 C7: combinaciones declaradas (mundo cerrado) ────────────────
const TIER_OK = [{ id: 't1', min_quantity: 1, price: 1000 }];
const VALUES_2X2 = [
  { id: 'algodon', label: 'Algodón', price_modifier: 0, module_id: 'm-mat', module_name: 'Material' },
  { id: 'lino', label: 'Lino', price_modifier: 0, module_id: 'm-mat', module_name: 'Material' },
  { id: 's', label: 'S', price_modifier: 0, module_id: 'm-talle', module_name: 'Talle' },
  { id: 'm', label: 'M', price_modifier: 0, module_id: 'm-talle', module_name: 'Talle' },
];
const mkCfg = (id: string, valueIds: string[], extra: Partial<ProductConfiguration> = {}): ProductConfiguration => ({
  id,
  value_ids: valueIds,
  stock: null,
  is_active: 1,
  ...extra,
});

describe('canonicalValueIds / configurationKey / indexConfigurations', () => {
  it('la identidad de la tupla es el conjunto ordenado de value_ids', () => {
    expect(canonicalValueIds(['s', 'algodon'])).toEqual(['algodon', 's']);
    expect(configurationKey(['s', 'algodon'])).toBe(configurationKey(['algodon', 's']));
    expect(configurationKey(['algodon', 's'])).not.toBe(configurationKey(['algodon', 'm']));
  });

  it('ignora ids vacíos/repetidos al indexar y no lanza con basura', () => {
    const idx = indexConfigurations([
      mkCfg('c1', ['algodon', 's']),
      mkCfg('c2', ['s', 'algodon'], { is_active: 0 }),
      null as unknown as ProductConfiguration,
    ]);
    expect(idx.get(configurationKey(['algodon', 's']))?.id).toBe('c2');
    expect(indexConfigurations(undefined).size).toBe(0);
  });
});

describe('enumerateValueTuples (filas del cartesiano)', () => {
  it('enumera el producto cartesiano con etiquetas legibles', () => {
    const { tuples, truncated } = enumerateValueTuples(VALUES_2X2);
    expect(truncated).toBe(false);
    expect(tuples).toHaveLength(4);
    expect(tuples.map((row) => row.key)).toEqual([
      configurationKey(['algodon', 's']),
      configurationKey(['algodon', 'm']),
      configurationKey(['lino', 's']),
      configurationKey(['lino', 'm']),
    ]);
    expect(tuples[0].labels).toEqual(['Material: Algodón', 'Talle: S']);
  });

  it('sin valores devuelve lista vacía', () => {
    expect(enumerateValueTuples([])).toEqual({ tuples: [], truncated: false });
  });
});

describe('configurationStatus', () => {
  it('inactiva gana, stock 0 = sin stock, stock null = activa (sin control)', () => {
    expect(configurationStatus({ is_active: 0, stock: 5 })).toBe('inactive');
    expect(configurationStatus({ is_active: 1, stock: 0 })).toBe('sold_out');
    expect(configurationStatus({ is_active: 1, stock: null })).toBe('active');
    expect(configurationStatus({ is_active: 1, stock: 7 })).toBe('active');
  });
});

describe('parseStockInput (input de stock por fila)', () => {
  it('vacío = null (sin control)', () => {
    expect(parseStockInput('')).toEqual({ ok: true, stock: null });
    expect(parseStockInput('  ')).toEqual({ ok: true, stock: null });
    expect(parseStockInput(null)).toEqual({ ok: true, stock: null });
  });

  it('entero ≥ 0 vale, incluido 0', () => {
    expect(parseStockInput('0')).toEqual({ ok: true, stock: 0 });
    expect(parseStockInput('12')).toEqual({ ok: true, stock: 12 });
    expect(parseStockInput(12)).toEqual({ ok: true, stock: 12 });
  });

  it('rechaza negativos, fracciones y texto', () => {
    expect(parseStockInput('-1').ok).toBe(false);
    expect(parseStockInput('1.5').ok).toBe(false);
    expect(parseStockInput('abc').ok).toBe(false);
    expect(parseStockInput(undefined).ok).toBe(true); // undefined = vacío
  });
});

describe('getConfigurationCoverage (activas vs cartesiano)', () => {
  it('sin configs usa la cobertura vieja por allowlists como fallback', () => {
    const cov = getConfigurationCoverage(TIER_OK, VALUES_2X2, []);
    expect(cov).toMatchObject({ source: 'legacy', total: 4, active: 4, missing: 0 });
  });

  it('el fallback legacy respeta las allowlists viejas', () => {
    const deps = [
      { parent_module_id: 'm-mat', parent_value_id: 'algodon', child_module_id: 'm-talle', child_value_id: 's' },
    ];
    const cov = getConfigurationCoverage(TIER_OK, VALUES_2X2, [], deps);
    expect(cov).toMatchObject({ source: 'legacy', total: 4, ok: 3, active: 3, missing: 1 });
  });

  it('cuenta solo las declaradas ACTIVAS contra el cartesiano', () => {
    const configs = [
      mkCfg('c1', ['algodon', 's']),
      mkCfg('c2', ['algodon', 'm'], { is_active: 0 }),
      mkCfg('c3', ['lino', 's'], { stock: 0 }),
    ];
    const cov = getConfigurationCoverage(TIER_OK, VALUES_2X2, configs);
    expect(cov).toMatchObject({
      source: 'configurations',
      total: 4,
      declared: 3,
      active: 2,
      inactive: 1,
      soldOut: 1,
      ok: 2,
      missing: 2,
      hasValues: true,
      hasTiers: true,
    });
    expect(cov.undeclared).toEqual(['Material: Algodón + Talle: M', 'Material: Lino + Talle: M']);
  });

  it('ignora filas declaradas que no pertenecen al cartesiano (valores desasignados)', () => {
    const configs = [mkCfg('c1', ['algodon', 's']), mkCfg('ghost', ['algodon', 'xl'])];
    const cov = getConfigurationCoverage(TIER_OK, VALUES_2X2, configs);
    expect(cov).toMatchObject({ total: 4, declared: 1, active: 1, missing: 3 });
  });

  it('un producto sin valores o sin volúmenes no computa cobertura', () => {
    expect(getConfigurationCoverage([], VALUES_2X2, [mkCfg('c1', ['algodon', 's'])])).toMatchObject({
      total: 4,
      hasTiers: false,
      active: 1,
    });
    expect(getConfigurationCoverage(TIER_OK, [], [])).toMatchObject({ hasValues: false, total: 0 });
  });
});

// ─── F1 (S2/S5): precio final por combinación × volumen ────────────────
//
// El admin edita el precio FINAL de una combinación en un volumen. La fila
// explícita (contrato B1: GET/PUT/DELETE .../configurations/:id/tiers) tiene
// prioridad; sin fila, el precio se calcula con la fórmula vigente
// (tier + Σ extras). Nada de ceros: una fila inválida se descarta.

describe('normalizeExplicitTiers (filas B1 tolerantes)', () => {
  it('acepta un array válido, lo ordena y descarta basura', () => {
    const raw = [
      { min_quantity: 6, price: 1500 },
      { min_quantity: 1, price: 2000 },
      { min_quantity: 0, price: 1000 },       // cantidad inválida
      { min_quantity: 3, price: 0 },          // precio 0 válido (promo): lo acepta el back (CHECK >= 0)
      { min_quantity: 2, price: -5 },         // precio negativo
      { min_quantity: 4.5, price: 1000 },     // no entero
      { min_quantity: 12, price: '2500' },    // string numérico
      null,
      'x',
    ];
    expect(normalizeExplicitTiers(raw)).toEqual([
      { min_quantity: 1, price: 2000 },
      { min_quantity: 3, price: 0 },
      { min_quantity: 6, price: 1500 },
      { min_quantity: 12, price: 2500 },
    ]);
  });

  it('tolera JSON string y devuelve [] ante ausencia o corrupción', () => {
    expect(normalizeExplicitTiers('[{"min_quantity":6,"price":1500}]')).toEqual([
      { min_quantity: 6, price: 1500 },
    ]);
    expect(normalizeExplicitTiers(null)).toEqual([]);
    expect(normalizeExplicitTiers(undefined)).toEqual([]);
    expect(normalizeExplicitTiers('{no json')).toEqual([]);
    expect(normalizeExplicitTiers({ min_quantity: 1, price: 2 })).toEqual([]);
  });

  it('en duplicados gana la última fila del volumen', () => {
    expect(
      normalizeExplicitTiers([
        { min_quantity: 6, price: 1500 },
        { min_quantity: 6, price: 1400 },
      ])
    ).toEqual([{ min_quantity: 6, price: 1400 }]);
  });
});

describe('explicitTierPrice / unitPriceForConfiguration', () => {
  const EXPLICIT = [{ min_quantity: 6, price: 1500 }];

  it('devuelve el precio explícito solo para el volumen exacto', () => {
    expect(explicitTierPrice(EXPLICIT, 6)).toBe(1500);
    expect(explicitTierPrice(EXPLICIT, 1)).toBeNull();
    expect(explicitTierPrice([], 6)).toBeNull();
    expect(explicitTierPrice(EXPLICIT, 0)).toBeNull();
  });

  it('sin fila explícita cae a la fórmula vigente (tier + Σ extras)', () => {
    const values = [{ value_id: 'v1', price_modifier: 500 }];
    expect(unitPriceForConfiguration(1000, 1, values)).toBe(1500);
    expect(unitPriceForConfiguration(1000, 6, values, EXPLICIT)).toBe(1500);
    expect(unitPriceForConfiguration(900, 1, values, EXPLICIT)).toBe(1400);
  });

  it('el explícito reemplaza el cálculo (no se le suma nada)', () => {
    const values = [{ value_id: 'v1', price_modifier: 500 }];
    expect(unitPriceForConfiguration(1000, 6, values, EXPLICIT)).toBe(1500);
    expect(unitPriceForConfiguration(1000, 6, values, [{ min_quantity: 6, price: 900 }])).toBe(900);
  });

  it('configurationTierPrices arma la fila de la card: base, extras y final', () => {
    const rows = configurationTierPrices(
      [
        { id: 't1', min_quantity: 1, price: 1000 },
        { id: 't6', min_quantity: 6, price: 800 },
      ],
      [{ value_id: 'algodon', price_modifier: 500 }],
      [{ min_quantity: 6, price: 1500 }]
    );
    expect(rows).toEqual([
      { min_quantity: 1, base: 1000, extras: 500, computed: 1500, explicit: null, unit: 1500 },
      { min_quantity: 6, base: 800, extras: 500, computed: 1300, explicit: 1500, unit: 1500 },
    ]);
  });
});

describe('configurationLabels / configurationTitle / configurationCards', () => {
  it('titula la combinación en el orden de los módulos, no del payload', () => {
    expect(configurationLabels(['s', 'algodon'], VALUES_2X2)).toEqual([
      'Material: Algodón',
      'Talle: S',
    ]);
    expect(configurationTitle(['s', 'algodon'], VALUES_2X2)).toBe('Material: Algodón + Talle: S');
  });

  it('muestra ids desconocidos al final para no mentir por omisión', () => {
    expect(configurationTitle(['ghost', 'algodon'], VALUES_2X2)).toBe('Material: Algodón + ghost');
  });

  it('oculta combinaciones con valores desasignados (no se pueden vender)', () => {
    const cards = configurationCards(
      [mkCfg('c1', ['algodon', 'm']), mkCfg('c2', ['algodon', 'fantasma'])],
      VALUES_2X2
    );
    expect(cards.map((c) => c.config.id)).toEqual(['c1']);
  });

  it('arma una card por combinación declarada, ordenadas por título', () => {
    const cards = configurationCards(
      [mkCfg('c2', ['lino', 's']), mkCfg('c1', ['algodon', 'm'], { is_active: 0 })],
      VALUES_2X2
    );
    expect(cards.map((c) => [c.config.id, c.title, c.status])).toEqual([
      ['c1', 'Material: Algodón + Talle: M', 'inactive'],
      ['c2', 'Material: Lino + Talle: S', 'active'],
    ]);
    expect(cards[0].value_ids).toEqual(['algodon', 'm']);
    expect(configurationCards([], VALUES_2X2)).toEqual([]);
  });
});
