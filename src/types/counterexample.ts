export type DomainValue = string | number;

export type RuleOperator =
  | 'in'
  | 'neq'
  | 'eq'
  | 'gte'
  | 'lte'
  | 'member_load_lte'
  | 'max_load_lte'
  | 'min_load_gte'
  | 'no_consecutive'
  | 'none_eq'
  | 'linear_gte'
  | 'linear_lte'
  | 'and_gte'
  | 'sum_gte'
  | 'sum_lte';

export interface DomainVariable {
  varId: string;
  domain: DomainValue[];
}

export interface CompiledRule {
  ruleId: string;
  description: string;
  scope: string[];
  operator: RuleOperator;
  params: Record<string, unknown>;
  isHardAxiom: boolean;
}

export type Assignment = Record<string, DomainValue>;

export interface CspConstraint {
  id: string;
  variables: string[];
  evaluate: (assignment: Assignment) => boolean;
}

export interface CspProblem {
  variables: DomainVariable[];
  constraints: CspConstraint[];
}

export interface MusResult {
  satisfiable: boolean;
  musIds: string[];
}

export interface ObjectiveSolveResult {
  solution: Assignment;
  score: number;
  solutionCount: number;
}

export type LabVerdict = 'COUNTEREXAMPLE_FOUND' | 'QED_VERIFIED' | 'UNSAT_CONFLICT';

export interface CounterexampleEvalResult {
  presetId: string;
  verdict: LabVerdict;
  absurdityScore: number | null;
  absurdityThreshold: number;
  counterexample: Assignment | null;
  legalSolution: Assignment | null;
  satisfiable: boolean;
  musRuleIds: string[];
  rulesEvaluated: string[];
  solveMs: number;
}

export interface PresetPayload {
  presetId: string;
  name: string;
  variables: DomainVariable[];
  absurdityFormula: string;
  absurdityThreshold: number;
  initialRules: CompiledRule[];
  patchSequenceForQED: CompiledRule[];
  overConstraintForUNSAT: CompiledRule;
}

export interface PresetDataset {
  project: string;
  kernel: string;
  presets: PresetPayload[];
}
