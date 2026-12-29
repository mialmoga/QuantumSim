#!/usr/bin/env python3
"""
07-orbital_sizes.py — Tamaño real de cada orbital, en src/orbital_cache/_atlas/metadata.json

    python3 DOCS/tools/07-orbital_sizes.py        (después de volver a hornear el atlas con 01)

Las formas (dónde están los puntos) son las del átomo de hidrógeno y no se tocan. Lo que cambia es
la escala: antes salía de las reglas de Slater, que en los átomos pesados agrandan la última capa
hasta 3 veces. Ahora sale de orbital_sizes.json, la distancia media <r> de cada orbital, en radios
de Bohr, calculada con Hartree-Fock promediado en esfera, espines separados y relatividad escalar
(PySCF, base ANO-RCC). La base llega al curio (96): del 97 al 118 se corrige Slater con la misma
proporción que el elemento de arriba en la tabla, o que el más pesado calculado en las capas de adentro.
"""
import json, os
import numpy as np
from scipy.special import eval_genlaguerre

HERE  = os.path.dirname(os.path.abspath(__file__))
ATLAS = os.path.join(HERE, '../../src/orbital_cache/_atlas/metadata.json')
A0    = 52.9177

def hydrogen(n, l):
    """(<r>, radio que encierra el 95 %) del hidrógeno, en radios de Bohr"""
    r = np.linspace(1e-3, 10 * n * n, 20000)
    x = 2 * r / n
    p = (np.exp(-x / 2) * x**l * eval_genlaguerre(n - l - 1, 2 * l + 1, x) * r) ** 2
    c = np.cumsum(p)
    return (p * r).sum() / p.sum(), r[np.searchsorted(c, 0.95 * c[-1])]

def main():
    mean  = json.load(open(os.path.join(HERE, 'orbital_sizes.json')))
    atlas = json.load(open(ATLAS))
    table = atlas['scale_table']
    Z     = {s: round(sum(o['electrons'] for o in t.values())) for s, t in table.items()}
    at    = {z: s for s, z in Z.items()}
    form  = {}
    slater = lambda s, k: next((o.get('r_slater_pm', o['r_sample_pm']) for q, o in table[s].items() if q.startswith(k + '_')), None)
    def size(s, k):
        n, l = int(k[0]), 'spdf'.index(k[1])
        m, r95 = form.setdefault(k, hydrogen(n, l))
        if s in mean and k in mean[s]:
            return mean[s][k] / m * r95 * A0
        up, ku = at.get(Z[s] - 32), f'{n - 1}{k[1]}'
        if up in mean and ku in mean[up] and k in ('7s', '7p', '6d', '5f'):
            return slater(s, k) * size(up, ku) / slater(up, ku)
        # El más pesado que sí tiene ese orbital; el 7p no lo tiene nadie: se usa el 6p del plomo
        ref, kr = ('Pb', '6p') if k == '7p' else (max((q for q in mean if k in mean[q]), key=Z.get), k)
        return slater(s, k) * size(ref, kr) / slater(ref, kr)
    new = {s: {k: size(s, k[:2]) for k in t} for s, t in table.items()}
    for s, t in table.items():
        for k, o in t.items():
            o.setdefault('r_slater_pm', o['r_sample_pm'])
            o['r_sample_pm'] = round(new[s][k], 1)
    json.dump(atlas, open(ATLAS, 'w'), ensure_ascii=False, separators=(',', ':'))
    print(f'{len(table)} elementos')

if __name__ == '__main__':
    main()
