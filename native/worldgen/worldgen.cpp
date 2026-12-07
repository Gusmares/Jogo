// NEON ENGINE — primeiro módulo C++ (WebAssembly): carimbo de montanha procedural.
// Porta fiel de engine/editor/world-gen.js (mesmo hash, mesmo ruído, mesma fórmula): o teste de paridade compara os dois valor a valor.
// Sem alocação, sem I/O, sem estado global: entra número, sai número. Exporta wg_mountain (um ponto) e wg_stamp (uma grade inteira de uma vez).
#include <cmath>
#include <cstdint>

namespace {
inline double hash2(int32_t ix, int32_t iz, int32_t seed) {
  int32_t h = (int32_t)((uint32_t)ix * 374761393u + (uint32_t)iz * 668265263u + (uint32_t)seed * 1442695041u);   // Math.imul + |0 do JS
  h = (int32_t)((uint32_t)(h ^ (int32_t)((uint32_t)h >> 13)) * 1274126177u);
  h ^= (int32_t)((uint32_t)h >> 16);
  return (double)(uint32_t)h / 4294967296.0;
}
double noise(double x, double z, int32_t seed) {
  double fxl = std::floor(x), fzl = std::floor(z); int32_t ix = (int32_t)fxl, iz = (int32_t)fzl; double fx = x - fxl, fz = z - fzl;
  double u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  double a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed), c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
double fbm(double x, double z, int32_t seed, int oct) {
  double s = 0, a = 0.5, f = 1, n = 0;
  for (int i = 0; i < oct; i++) { s += a * noise(x * f, z * f, seed + i * 17); n += a; f *= 2.03; a *= 0.5; }
  return s / n;
}
double ridged(double x, double z, int32_t seed, int oct) {
  double s = 0, a = 0.5, f = 1, n = 0, w = 1;
  for (int i = 0; i < oct; i++) {
    double r = 1 - std::fabs(noise(x * f, z * f, seed + i * 31) * 2 - 1); r *= r; r *= w;
    w = std::fmin(1.0, std::fmax(0.0, r * 2)); s += a * r; n += a; f *= 2.1; a *= 0.5;
  }
  return s / n;
}
}  // namespace

extern "C" {
// kind: 0 pico, 1 cordilheira, 2 colina, 3 planalto (mesma ordem de WorldGen.KINDS)
double wg_mountain(double dx, double dz, double R, double H, double rough, int32_t seed, int32_t kind, double angleDeg) {
  double d = std::hypot(dx, dz); if (d >= R) return 0;
  rough = std::fmin(1.0, std::fmax(0.0, rough));
  double t = d / R, env;
  if (kind == 1) {
    double ang = angleDeg * M_PI / 180.0, ca = std::cos(ang), sa = std::sin(ang), along = dx * ca + dz * sa, across = -dx * sa + dz * ca;
    double e1 = 1 - std::fmin(1.0, std::fabs(across) / (R * 0.32)), e2 = 1 - std::fmin(1.0, std::fabs(along) / R);
    env = std::pow(std::fmax(0.0, e1), 1.4) * (0.55 + 0.45 * std::fmax(0.0, e2)) * std::pow(std::fmax(0.0, e2), 0.35);
  } else if (kind == 2) env = 0.5 + 0.5 * std::cos(M_PI * t);
  else if (kind == 3) env = std::pow(std::fmin(1.0, (1 - t) * 3.2), 1.2);
  else env = std::pow(1 - t * t, 1.6) * (1 - t * 0.15);
  double s4 = std::fmin(1.0, (1 - t) * 4), edge = s4 * s4 * (3 - 2 * s4); env *= edge;
  double sc = 1 / std::fmax(8.0, R * 0.22);
  double big = ridged(dx * sc, dz * sc, seed, 5), fine = fbm(dx * sc * 4, dz * sc * 4, seed + 99, 3);
  double shape = kind == 2 ? 0.75 + 0.5 * fbm(dx * sc, dz * sc, seed, 3) : kind == 3 ? 0.9 + 0.2 * fine : (1 - rough) + rough * (0.35 + 1.1 * big);
  double h = H * env * shape + (kind == 3 ? 0 : H * 0.04 * rough * (fine - 0.5) * 2 * env);
  return h > 0 ? h : 0;
}
// preenche out[nx*nz] (linha a linha, z externo) com a montanha numa grade de pontos espaçados 'step'; x0,z0 = canto da grade, (cx,cz) = centro da montanha
void wg_stamp(double* out, int32_t nx, int32_t nz, double x0, double z0, double step, double cx, double cz, double R, double H, double rough, int32_t seed, int32_t kind, double angleDeg) {
  for (int32_t j = 0; j < nz; j++) for (int32_t i = 0; i < nx; i++) out[j * nx + i] = wg_mountain(x0 + i * step - cx, z0 + j * step - cz, R, H, rough, seed, kind, angleDeg);
}
}
