import type {
  Assignment,
  CspConstraint,
  CspProblem,
  DomainValue,
  DomainVariable,
  MusResult,
  ObjectiveSolveResult,
} from '../types/counterexample';

function constraintFullyAssigned(constraint: CspConstraint, assignment: Assignment): boolean {
  for (const varId of constraint.variables) {
    if (!(varId in assignment)) return false;
  }
  return true;
}

function isConsistent(constraints: CspConstraint[], assignment: Assignment): boolean {
  for (const constraint of constraints) {
    if (constraintFullyAssigned(constraint, assignment) && !constraint.evaluate(assignment)) {
      return false;
    }
  }
  return true;
}

/**
 * 确定性有限域 CSP 搜索：MRV 变量选择 + 回溯。
 * onSolution 返回 false 时提前终止搜索。
 */
export function searchSolutions(
  problem: CspProblem,
  onSolution: (assignment: Assignment) => boolean | void,
): void {
  const { variables, constraints } = problem;
  const assignment: Assignment = {};

  const remainingValues = (varDef: DomainVariable): DomainValue[] => {
    const values: DomainValue[] = [];
    for (const value of varDef.domain) {
      assignment[varDef.varId] = value;
      let ok = true;
      for (const constraint of constraints) {
        if (!constraintFullyAssigned(constraint, assignment)) continue;
        if (!constraint.evaluate(assignment)) {
          ok = false;
          break;
        }
      }
      delete assignment[varDef.varId];
      if (ok) values.push(value);
    }
    return values;
  };

  const backtrack = (assignedCount: number): boolean => {
    if (assignedCount === variables.length) {
      return onSolution({ ...assignment }) !== false;
    }

    let chosen: DomainVariable | null = null;
    let chosenValues: DomainValue[] = [];
    let minRemaining = Number.POSITIVE_INFINITY;

    for (const varDef of variables) {
      if (varDef.varId in assignment) continue;
      const values = remainingValues(varDef);
      if (values.length === 0) return true; // 当前分支死胡同，继续其他分支
      if (values.length < minRemaining) {
        minRemaining = values.length;
        chosen = varDef;
        chosenValues = values;
        if (minRemaining === 1) break; // MRV 最小值已无法更小
      }
    }

    if (!chosen) return true;

    for (const value of chosenValues) {
      assignment[chosen.varId] = value;
      const keepSearching = backtrack(assignedCount + 1);
      delete assignment[chosen.varId];
      if (!keepSearching) return false;
    }
    return true;
  };

  backtrack(0);
}

export function solveCsp(problem: CspProblem): Assignment | null {
  let solution: Assignment | null = null;
  searchSolutions(problem, (assignment) => {
    solution = assignment;
    return false;
  });
  return solution;
}

export function isSatisfiable(problem: CspProblem): boolean {
  return solveCsp(problem) !== null;
}

/**
 * 枚举全部可行解，按确定性搜索顺序返回目标函数严格最大的解。
 * 目标值相等时保留先找到的解。
 */
export function solveMaxObjective(
  problem: CspProblem,
  objective: (assignment: Assignment) => number,
): ObjectiveSolveResult | null {
  let best: Assignment | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  let solutionCount = 0;

  searchSolutions(problem, (assignment) => {
    solutionCount += 1;
    const score = objective(assignment);
    if (best === null || score > bestScore) {
      best = assignment;
      bestScore = score;
    }
  });

  if (best === null) return null;
  return { solution: best, score: bestScore, solutionCount };
}

/**
 * 删除法 MUS 提取：固定硬公理，按原始顺序逐条试删软约束，
 * 若删除后仍不可满足则永久剔除，最终保留的软约束即一个极小不可满足子集。
 */
export function extractMUS(params: {
  variables: DomainVariable[];
  hardConstraints: CspConstraint[];
  softConstraints: CspConstraint[];
}): MusResult {
  const { variables, hardConstraints, softConstraints } = params;

  const unsatWith = (soft: CspConstraint[]): boolean =>
    solveCsp({ variables, constraints: [...hardConstraints, ...soft] }) === null;

  if (!unsatWith(softConstraints)) {
    return { satisfiable: true, musIds: [] };
  }

  let kept: CspConstraint[] = [...softConstraints];

  for (const candidate of softConstraints) {
    if (!kept.includes(candidate)) continue;
    const trial = kept.filter((constraint) => constraint !== candidate);
    if (unsatWith(trial)) {
      kept = trial;
    }
  }

  return { satisfiable: false, musIds: kept.map((constraint) => constraint.id) };
}
