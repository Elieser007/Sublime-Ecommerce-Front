import { describe, it, expect } from 'vitest';
import {
  activeTiers,
  finalPrice,
  formatGs,
  getCoverage,
  normalizeVolumeModifiers,
  selectedModifier,
  sumModifiers,
  unitPriceForTier,
  validateNewVolume,
  validateNewVariety,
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
