# Licencias

**QSim (Quantum Chemistry Simulator)** · © 2026 Brujito

QSim es software libre: puedes usarlo, estudiarlo, cambiarlo y compartirlo bajo los términos de la
Licencia Pública General de GNU, versión 3 (GPL-3.0). Si repartes una versión tuya, comparte también
su código con esta misma licencia. Se entrega SIN NINGUNA GARANTÍA. El texto completo está en `LICENSE`.

Código fuente: https://github.com/mialmoga/QuantumSim

## Tus clases y tus materiales son tuyos

- Los archivos de clase (`.qsim`) que hagas con QSim no son parte del programa. Ponles la licencia que
  quieras, compártelos o véndelos.
- Lo mismo con los materiales que hagas en ShaderLab.
- Las clases que vienen en la carpeta `clases/` son GPL-3.0, como el resto, si no dicen otra cosa.

## Versiones anteriores

Hasta diciembre de 2026 QSim se publicó con licencia MIT. Quien tenga esas versiones las conserva así.

## Lo que hicieron otros

Cada parte conserva su propia licencia y su autor.

| Qué | Dónde | Licencia |
|---|---|---|
| three.js · © three.js authors | `lib/three` | MIT |
| QR Code Generator · © 2009 Kazuhiko Arase | `lib/qr/qrcode.js` | MIT |
| jsQR | `lib/qr/jsQR.js` | Apache-2.0 |
| MediaPipe Hands · © Google | `components/mediapipe` | Apache-2.0 |
| JSZip · © 2009-2016 Stuart Knightley (usa pako, MIT) | `ShaderLab/js/jszip.min.js` | MIT o GPL-3.0; aquí, MIT |
| marked · © 2011-2025 Christopher Jeffrey | `components/marked.min.js` | MIT |
| Prism | `components/prism*` | MIT |
| Tailwind CSS | `components/twcss.js` | MIT |
| Inter · © 2020 The Inter Project Authors | `lib/inter` | SIL OFL 1.1 |

La piel metálica (`src/renderer/metalMono.js`) viene de MoNo, el tamagotchi 3D de Brujito, también GPL-3.0.

## La ciencia que usamos

QSim simplifica todos estos trabajos. Si algo está mal, el error es nuestro, no de ellos.

**Percepción: el brillo de los átomos y el volumen del sonido**

- Stevens, S. S. (1957). On the psychophysical law. *Psychological Review* 64, 153–181.
- Bujack, R., Stark, E. N., Turton, T. L., Miller, J. M. y Rogers, D. H. (2025). The Geometry of Color in the Light of a Non-Riemannian Space. *Computer Graphics Forum* 44(3), e70136. [doi:10.1111/cgf.70136](https://doi.org/10.1111/cgf.70136)

**Átomos y enlaces**

- Slater, J. C. (1930). Atomic Shielding Constants. *Physical Review* 36, 57–64. Con qué fuerza jala el núcleo a cada electrón.
- Sun, Q. et al. (2020). Recent developments in the PySCF program package. *Journal of Chemical Physics* 153, 024109. [doi:10.1063/5.0006074](https://doi.org/10.1063/5.0006074) Con este programa calculamos el tamaño de cada orbital, del hidrógeno al curio (`DOCS/tools/07-orbital_sizes.py`).
- Morse, P. M. (1929). Diatomic Molecules According to the Wave Mechanics. II. Vibrational Levels. *Physical Review* 34, 57–64. Cómo se estira y se rompe un enlace.
- Pauling, L. (1932). The Nature of the Chemical Bond. IV. The Energy of Single Bonds and the Relative Electronegativity of Atoms. *Journal of the American Chemical Society* 54, 3570–3582.
- Gillespie, R. J. y Nyholm, R. S. (1957). Inorganic stereochemistry. *Quarterly Reviews, Chemical Society* 11, 339–380. La forma de las moléculas (teoría VSEPR).

**Moléculas que se atraen**

- Jones, J. E. (1924). On the determination of molecular fields. II. From the equation of state of a gas. *Proceedings of the Royal Society A* 106, 463–477. El autor es quien después firmó como Lennard-Jones.
- Joung, I. S. y Cheatham, T. E. (2008). Determination of Alkali and Halide Monovalent Ion Parameters for Use in Explicitly Solvated Biomolecular Simulations. *Journal of Physical Chemistry B* 112, 9020–9041. [doi:10.1021/jp8001614](https://doi.org/10.1021/jp8001614)
- Shannon, R. D. (1976). Revised effective ionic radii and systematic studies of interatomic distances in halides and chalcogenides. *Acta Crystallographica A* 32, 751–767.
- Potoff, J. J. y Siepmann, J. I. (2001). Vapor–liquid equilibria of mixtures containing alkanes, carbon dioxide, and nitrogen. *AIChE Journal* 47, 1676–1682. El nitrógeno de la jeringa (TraPPE).
- Zhang, L. y Siepmann, J. I. (2006). Direct calculation of Henry's law constants from Gibbs ensemble Monte Carlo simulations: nitrogen, oxygen, carbon dioxide and methane in ethanol. *Theoretical Chemistry Accounts* 115, 391–397. El oxígeno de la jeringa (TraPPE).
- Bernal, J. D. y Fowler, R. H. (1933). A Theory of Water and Ionic Solution, with Particular Reference to Hydrogen and Hydroxyl Ions. *Journal of Chemical Physics* 1, 515–548. Cómo se acomoda el agua en el hielo.

**Movimiento, calor y reacciones**

- Verlet, L. (1967). Computer "Experiments" on Classical Fluids. I. Thermodynamical Properties of Lennard-Jones Molecules. *Physical Review* 159, 98–103.
- Tuckerman, M., Berne, B. J. y Martyna, G. J. (1992). Reversible multiple time scale molecular dynamics. *Journal of Chemical Physics* 97, 1990–2001. El método r-RESPA.
- Langevin, P. (1908). Sur la théorie du mouvement brownien. *Comptes Rendus de l'Académie des Sciences* 146, 530–533. El baño de calor.
- Evans, M. G. y Polanyi, M. (1938). Inertia and driving force of chemical reactions. *Transactions of the Faraday Society* 34, 11–24. La barrera de las reacciones.

**El núcleo**

- Thomson, J. J. (1904). On the Structure of the Atom. *Philosophical Magazine* 7, 237–265. De ahí viene el problema de repartir cargas en una esfera; aquí se usa para acomodar los nucleones.
- Woods, R. D. y Saxon, D. S. (1954). Diffuse Surface Optical Model for Nucleon-Nuclei Scattering. *Physical Review* 95, 577–578.

## Quién hizo QSim

Brujito, con Éter (Gemini), Velvet (GPT) y Ámbar (Claude). Éter hizo la base de datos de los elementos.

Gracias a Joshua Gunter, que lo probó con ojos nuevos y nos enseñó cómo se vive QSim desde el otro lado de la pantalla.

El tardígrado al microscopio (`src/zoom/tardigrado.html`) y la burbuja de jabón (`src/zoom/burbuja.html`) también son de casa: Brujito con Ámbar (Claude).
