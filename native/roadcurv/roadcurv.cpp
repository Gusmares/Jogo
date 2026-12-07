// Porta fiel do laço de relaxação de roadLimitarCurvaturaVertical (projects/neon-coast/js/world/terrain.js).
// Limita |y''| do greide por Gauss-Seidel, com nós travados. Sem libc: entram e saem arrays na memória do módulo.
// Mesma ordem de operações do JS (double), para o resultado ser idêntico bit a bit.
#define MAXN 32768
static double S[MAXN], Y[MAXN];
static unsigned char TRAVA[MAXN];

extern "C" {
int rc_max() { return MAXN; }
double* rc_s() { return S; }
double* rc_y() { return Y; }
unsigned char* rc_trava() { return TRAVA; }

// devolve quantas iterações rodou
int rc_relax(int m, double kmax) {
  int it = 0;
  for (; it < 900; it++) {
    double mx = 0;
    for (int j = 1; j < m - 1; j++) {
      if (TRAVA[j]) continue;
      const double h1 = S[j] - S[j - 1], h2 = S[j + 1] - S[j];
      const double seg = 2 * ((Y[j + 1] - Y[j]) / h2 - (Y[j] - Y[j - 1]) / h1) / (h1 + h2);
      const double ex = __builtin_fabs(seg) - kmax;
      if (ex > 0) {
        if (ex > mx) mx = ex;
        Y[j] += .9 * (seg > 0 ? 1.0 : -1.0) * ex * h1 * h2 / 2;
      }
    }
    if (mx < kmax * .03) break;
  }
  return it;
}
}
