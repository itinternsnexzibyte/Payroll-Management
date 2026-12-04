# Roadmap — planned modules

These modules are planned and are **not implemented**. No screens, routes or buttons exist for them yet, by design: incomplete forms would be confusing in production.

## Employee health insurance application
- Status: planned.
- Expected integration: employee self-service request, approval by HR, and a deduction component fed through the existing input mappings.
- Keep it separate from statutory PF/ESI/TDS settings.

## Employee salary advance application
- Status: planned.
- Today the advance is entered by authorised users as a monthly input (Salary advance / advance recovery mapping). It is not requested by employees.
- Expected integration: employee request, approval workflow, repayment schedule that writes the monthly advance recovery input.

## Form 16 generation
- Status: planned.
- Employer PAN, Employer TAN, and TDS calculations are preserved in the architecture so annual Form 16 Part A/B certificates can be added cleanly in a future phase without schema rewrites.
