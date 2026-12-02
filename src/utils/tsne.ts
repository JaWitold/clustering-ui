/**
 * Deterministic t-Distributed Stochastic Neighbor Embedding (t-SNE) for projecting
 * high-dimensional feature vectors into 2D while preserving local neighborhoods.
 */

export interface TSNEOptions {
  /** Target perplexity (automatically clamped to fit the sample size). Defaults to 30. */
  perplexity?: number
  /** Gradient descent steps. Defaults to 300. */
  iterations?: number
  /** Step size multiplier. Defaults to 200. */
  learningRate?: number
  /** PRNG seed for reproducible initial jitter. Defaults to 42. */
  seed?: number
}

export interface TSNEResult {
  coordinates: [number, number][]
  klDivergence: number
  effectivePerplexity: number
  iterations: number
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function squaredDistances(vectors: number[][]): Float64Array {
  const n = vectors.length
  const d = vectors[0].length
  const dist2 = new Float64Array(n * n)
  for (let i = 0; i < n; i++) {
    const vi = vectors[i]
    for (let j = i + 1; j < n; j++) {
      const vj = vectors[j]
      let sum = 0
      for (let k = 0; k < d; k++) {
        const diff = (vi[k] ?? 0) - (vj[k] ?? 0)
        sum += diff * diff
      }
      dist2[i * n + j] = sum
      dist2[j * n + i] = sum
    }
  }
  return dist2
}

/** Computes symmetric joint probability matrix P from pairwise distances via perplexity binary search. */
function jointProbabilities(dist2: Float64Array, n: number, perplexity: number): Float64Array {
  const targetH = Math.log(perplexity)
  const pCond = new Float64Array(n * n)
  const row = new Float64Array(n)

  for (let i = 0; i < n; i++) {
    let beta = 1.0
    let betaMin = -Infinity
    let betaMax = Infinity

    for (let step = 0; step < 50; step++) {
      let sumP = 0
      let sumDP = 0
      for (let j = 0; j < n; j++) {
        if (i === j) {
          row[j] = 0
          continue
        }
        const d2 = dist2[i * n + j]
        const p = Math.exp(-d2 * beta)
        row[j] = p
        sumP += p
        sumDP += d2 * p
      }

      if (sumP < 1e-16) {
        const uniform = 1 / Math.max(n - 1, 1)
        for (let j = 0; j < n; j++) row[j] = i === j ? 0 : uniform
        break
      }

      // Entropy H(P_i) = log(sumP) + beta * sum(d2 * exp(-beta*d2)) / sumP
      const h = Math.log(sumP) + (beta * sumDP) / sumP
      const hDiff = h - targetH
      if (Math.abs(hDiff) < 1e-5) {
        for (let j = 0; j < n; j++) row[j] /= sumP
        break
      }
      if (hDiff > 0) {
        betaMin = beta
        beta = isFinite(betaMax) ? (beta + betaMax) * 0.5 : beta * 2
      } else {
        betaMax = beta
        beta = isFinite(betaMin) ? (beta + betaMin) * 0.5 : beta * 0.5
      }
      if (step === 49) {
        for (let j = 0; j < n; j++) row[j] /= sumP
      }
    }

    for (let j = 0; j < n; j++) pCond[i * n + j] = row[j]
  }

  const pJoint = new Float64Array(n * n)
  const scale = 1 / (2 * n)
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const sym = Math.max((pCond[i * n + j] + pCond[j * n + i]) * scale, 1e-12)
      pJoint[i * n + j] = sym
      pJoint[j * n + i] = sym
    }
  }
  return pJoint
}

/** Projects vectors into 2D using seeded t-SNE. Returns null when fewer than 3 vectors are provided. */
export function computeTSNE(vectors: number[][], options: TSNEOptions = {}): TSNEResult | null {
  if (!vectors || vectors.length < 3 || !vectors[0]?.length) return null

  const n = vectors.length
  const maxPerplexity = Math.max(2, Math.floor((n - 1) / 3))
  const effectivePerplexity = Math.max(2, Math.min(options.perplexity ?? 30, maxPerplexity))
  const iterations = Math.max(50, options.iterations ?? 300)
  // Scale learning rate with N (scikit-learn 'auto'-style) so small samples don't overshoot
  const learningRate = options.learningRate ?? Math.max(40, Math.min(200, n / 4))
  const exaggerationSteps = Math.min(80, Math.floor(iterations / 3))

  const dist2 = squaredDistances(vectors)
  const pJoint = jointProbabilities(dist2, n, effectivePerplexity)

  const rand = mulberry32(options.seed ?? 42)
  const y = new Float64Array(n * 2)
  const dy = new Float64Array(n * 2)
  const iy = new Float64Array(n * 2)
  const gains = new Float64Array(n * 2).fill(1.0)
  const qNum = new Float64Array(n * n)

  for (let i = 0; i < n; i++) {
    // Box-Muller Gaussian * 1e-4 for small isotropic initialization
    const u1 = Math.max(rand(), 1e-12)
    const u2 = rand()
    const mag = Math.sqrt(-2.0 * Math.log(u1)) * 1e-4
    y[i * 2] = mag * Math.cos(2 * Math.PI * u2)
    y[i * 2 + 1] = mag * Math.sin(2 * Math.PI * u2)
  }

  for (let iter = 0; iter < iterations; iter++) {
    const pMult = iter < exaggerationSteps ? 4.0 : 1.0
    const momentum = iter < exaggerationSteps ? 0.5 : 0.8

    let qSum = 0
    for (let i = 0; i < n; i++) {
      const xi = y[i * 2]
      const yi = y[i * 2 + 1]
      for (let j = i + 1; j < n; j++) {
        const dx = xi - y[j * 2]
        const dz = yi - y[j * 2 + 1]
        const q = 1 / (1 + dx * dx + dz * dz)
        qNum[i * n + j] = q
        qNum[j * n + i] = q
        qSum += 2 * q
      }
    }
    const invQSum = qSum > 1e-16 ? 1 / qSum : 1

    dy.fill(0)
    for (let i = 0; i < n; i++) {
      const xi = y[i * 2]
      const yi = y[i * 2 + 1]
      let gx = 0
      let gy = 0
      for (let j = 0; j < n; j++) {
        if (i === j) continue
        const qij = Math.max(qNum[i * n + j] * invQSum, 1e-12)
        const pij = pJoint[i * n + j] * pMult
        const mult = 4 * (pij - qij) * qNum[i * n + j]
        gx += mult * (xi - y[j * 2])
        gy += mult * (yi - y[j * 2 + 1])
      }
      dy[i * 2] = gx
      dy[i * 2 + 1] = gy
    }

    let meanX = 0
    let meanY = 0
    for (let k = 0; k < n * 2; k++) {
      const sameSign = (dy[k] > 0) === (iy[k] > 0)
      gains[k] = Math.max(sameSign ? gains[k] * 0.8 : gains[k] + 0.2, 0.01)
      iy[k] = momentum * iy[k] - learningRate * gains[k] * dy[k]
      y[k] += iy[k]
    }
    for (let i = 0; i < n; i++) {
      meanX += y[i * 2]
      meanY += y[i * 2 + 1]
    }
    meanX /= n
    meanY /= n
    for (let i = 0; i < n; i++) {
      y[i * 2] -= meanX
      y[i * 2 + 1] -= meanY
    }
  }

  let qSum = 0
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = y[i * 2] - y[j * 2]
      const dz = y[i * 2 + 1] - y[j * 2 + 1]
      const q = 1 / (1 + dx * dx + dz * dz)
      qNum[i * n + j] = q
      qSum += 2 * q
    }
  }
  const invQSum = qSum > 1e-16 ? 1 / qSum : 1
  let klDivergence = 0
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const p = pJoint[i * n + j]
      const q = Math.max(qNum[i * n + j] * invQSum, 1e-12)
      klDivergence += 2 * p * Math.log(p / q)
    }
  }

  const coordinates: [number, number][] = []
  for (let i = 0; i < n; i++) {
    coordinates.push([y[i * 2], y[i * 2 + 1]])
  }

  return {
    coordinates,
    klDivergence: Math.max(0, klDivergence),
    effectivePerplexity,
    iterations,
  }
}
