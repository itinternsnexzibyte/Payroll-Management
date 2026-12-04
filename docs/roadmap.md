# Roadmap — delivered modules

All previously planned self-service and statutory modules are now implemented:

## Employee health insurance application
- Status: **implemented**.
- Self-service application (`/my/health-insurance`), HR review & approval workflow (`/health-insurance`), and payroll deduction fed through `inputMappings.healthInsurance` (`POST /health-insurance/setup-mapping` configures `HEALTH_INS`).
- Kept strictly separate from statutory PF / ESI / TDS settings.

## Employee salary advance application
- Status: **implemented**.
- Self-service request with live repayment schedule preview (`/my/advances`), HR approval workflow (`/advances`), and automatic creation of an active monthly recovery schedule that feeds `inputMappings.advanceRecovery` on payroll fill and auto-payroll.

## Form 16 generation
- Status: **implemented**.
- Annual Form 16 Part A/B certificates (UI + PDF) for HR (`/form16`) and employee self-service (`/my/form16`), built strictly from finalised payroll runs.
