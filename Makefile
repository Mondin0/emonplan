.PHONY: setup up down logs doctor test test-all test-integration test-e2e audit-ux dev
setup:
	sh scripts/setup.sh
up:
	docker compose up -d --build
down:
	docker compose down
logs:
	docker compose logs -f --tail=100
doctor:
	sh scripts/doctor.sh
dev:
	docker compose -f compose.yaml -f compose.dev.yaml up --build --watch
test:
	sh scripts/test-lifecycle.sh
	sh scripts/test-doctor.sh
	cd backend && go test -mod=vendor ./...
	cd frontend && npm test -- --run && npm run build
test-integration:
	@test -n "$$TEST_DATABASE_URL" || (echo 'Set TEST_DATABASE_URL to a disposable PostgreSQL test database' >&2; exit 1)
	cd backend && go test -mod=vendor ./... -run 'TestPlanImagePostgres|TestUnifilarPostgres|TestUsersPostgresIsolationAndLifecycle' -count=1 -v
test-e2e:
	sh scripts/test-e2e.sh
audit-ux:
	node scripts/audit-ux.mjs
test-all:
	sh scripts/test-all.sh
