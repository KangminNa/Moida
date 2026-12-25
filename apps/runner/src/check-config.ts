// 검사가 무엇을 어떻게 돌릴지 정하는 파일 (2026-12-25). 이것이 바뀌면 검사가 통과해도 느슨하게 한 것인지 알 수 없어
// 머지 승인의 메모에 적는다 (CodeReport.approvalNote). 앱의 workspace/check-config.ts와 같은 목록이다 (앱의 테스트가 견준다)
const CONFIG: readonly RegExp[] = [
  // CI
  /^\.(github|gitea|forgejo|circleci|buildkite|semaphore|woodpecker)\//i,
  /(^|\/)(\.gitlab-ci|\.travis|\.drone|\.woodpecker|\.?appveyor|azure-pipelines|bitbucket-pipelines|cloudbuild|codecov|\.codecov)\.ya?ml$/i,
  /(^|\/)Jenkinsfile$/i,
  // 명령을 적는 곳
  /(^|\/)(package\.json|deno\.jsonc?|composer\.json|turbo\.json|nx\.json|(gnu)?makefile|justfile|taskfile\.ya?ml|rakefile|noxfile\.py|tox\.ini|pom\.xml|build\.gradle(\.kts)?)$/i,
  /^\.(moida|husky)\//i,
  // 테스트 · 타입 · 린트 도구의 설정
  /(^|\/)(vitest|jest|playwright|cypress|karma|ava|wdio|eslint|stylelint|webdriver)\.[^/]+$/i,
  /(^|\/)\.(mocharc|eslintrc|eslintignore|stylelintrc|nycrc|c8rc|rspec|coveragerc|flake8|pylintrc|golangci)(\.[^/]+)?$/i,
  /(^|\/)(tsconfig[^/]*\.json|biome\.jsonc?|pyproject\.toml|pytest\.ini|setup\.cfg|mypy\.ini|ruff\.toml|conftest\.py|phpunit\.xml(\.dist)?|phpstan\.neon(\.dist)?|clippy\.toml)$/i,
];

export function isCheckConfig(path: string): boolean {
  return CONFIG.some((rule) => rule.test(path));
}
