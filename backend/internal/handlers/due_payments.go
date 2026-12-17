package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"kinetirx/backend/internal/httpx"
	"kinetirx/backend/internal/middleware"
	"kinetirx/backend/internal/models"
)

type duePaymentAllocationInput struct {
	Kind           string  `json:"kind" binding:"required"`
	InvoiceID      string  `json:"invoiceId"`
	Amount         float64 `json:"amount" binding:"required"`
	RoundOffAmount float64 `json:"roundOffAmount"`
}

type duePaymentInput struct {
	Method      string                      `json:"method" binding:"required"`
	Allocations []duePaymentAllocationInput `json:"allocations" binding:"required"`
}

type dueInvoiceSummary struct {
	ID                          string                   `json:"id"`
	InvoiceNo                   string                   `json:"invoiceNo"`
	Date                        string                   `json:"date"`
	OriginalAmount              float64                  `json:"originalAmount"`
	InvoiceTotal                float64                  `json:"invoiceTotal"`
	Subtotal                    float64                  `json:"subtotal"`
	DiscountAmount              float64                  `json:"discountAmount"`
	DiscountPercent             float64                  `json:"discountPercent"`
	RemainingAmount             float64                  `json:"remainingAmount"`
	LatestPaymentBillNo         string                   `json:"latestPaymentBillNo,omitempty"`
	LatestPaymentAmount         float64                  `json:"latestPaymentAmount,omitempty"`
	LatestPaymentRoundOffAmount float64                  `json:"latestPaymentRoundOffAmount,omitempty"`
	LatestPaymentMethod         string                   `json:"latestPaymentMethod,omitempty"`
	Items                       []models.SalesItemDetail `json:"items"`
}

type dueBillsSummary struct {
	PatientRef       string              `json:"patientRef"`
	LegacyBalance    float64             `json:"legacyBalance"`
	Invoices         []dueInvoiceSummary `json:"invoices"`
	TotalOutstanding float64             `json:"totalOutstanding"`
}

type duePaymentConflictError struct {
	message string
}

func (e duePaymentConflictError) Error() string {
	return e.message
}

func duePaymentConflict(message string) error {
	return duePaymentConflictError{message: message}
}

func lockDueAccount(ctx context.Context, tx pgx.Tx, patientRef string) error {
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, patientRef)
	if err != nil {
		return fmt.Errorf("failed to lock patient due account: %w", err)
	}
	return nil
}

func respondDuePaymentError(c *gin.Context, err error) {
	var conflict duePaymentConflictError
	if errors.As(err, &conflict) {
		httpx.Conflict(c, conflict.Error())
		return
	}
	httpx.Internal(c, "Failed to apply due payment")
}

func validateDuePayment(payment *duePaymentInput) error {
	if payment == nil {
		return nil
	}
	if strings.TrimSpace(payment.Method) == "" || len(payment.Method) > 80 {
		return errors.New("payment method must be between 1 and 80 characters")
	}
	if len(payment.Allocations) == 0 || len(payment.Allocations) > 100 {
		return errors.New("select between 1 and 100 due balances to pay")
	}
	seenInvoices := make(map[string]struct{}, len(payment.Allocations))
	legacyCount := 0
	total := 0.0
	for _, allocation := range payment.Allocations {
		if allocation.Amount <= 0 || allocation.Amount > 999999999999.99 ||
			math.Abs(roundCurrency(allocation.Amount)-allocation.Amount) > 0.000001 {
			return errors.New("allocation amounts must be positive and limited to two decimal places")
		}
		if math.Abs(roundCurrency(allocation.RoundOffAmount)-allocation.RoundOffAmount) > 0.000001 ||
			math.Abs(allocation.RoundOffAmount) > 0.500001 {
			return errors.New("round-off amounts must be limited to two decimal places and no more than 0.50")
		}
		if math.Abs(allocation.RoundOffAmount) > 0.000001 {
			rawAmount := roundCurrency(allocation.Amount - allocation.RoundOffAmount)
			if rawAmount <= 0 || math.Abs(math.Round(rawAmount)-allocation.Amount) > 0.000001 {
				return errors.New("round-off amount must match the nearest whole-unit allocation")
			}
		}
		total = roundCurrency(total + allocation.Amount)
		if total > 999999999999.99 {
			return errors.New("total payment exceeds the supported amount")
		}
		switch allocation.Kind {
		case "invoice":
			if strings.TrimSpace(allocation.InvoiceID) == "" {
				return errors.New("invoice allocations require an invoice ID")
			}
			if _, exists := seenInvoices[allocation.InvoiceID]; exists {
				return errors.New("an invoice can only be selected once")
			}
			seenInvoices[allocation.InvoiceID] = struct{}{}
		case "legacy":
			if math.Abs(allocation.RoundOffAmount) > 0.000001 {
				return errors.New("round-off is only supported for invoice allocations")
			}
			legacyCount++
			if legacyCount > 1 || allocation.InvoiceID != "" {
				return errors.New("the unallocated legacy balance can only be selected once")
			}
		default:
			return errors.New("allocation kind must be invoice or legacy")
		}
	}
	return nil
}

func (d *Deps) ListDueBills(c *gin.Context) {
	patientRef := strings.TrimSpace(c.Query("patientRef"))
	if patientRef == "" {
		httpx.BadRequest(c, "patientRef is required")
		return
	}

	summary := dueBillsSummary{PatientRef: patientRef, Invoices: []dueInvoiceSummary{}}
	err := d.DB.QueryRow(c.Request.Context(),
		`SELECT remaining_balance FROM patient_due_legacy WHERE patient_ref = $1`,
		patientRef,
	).Scan(&summary.LegacyBalance)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		httpx.Internal(c, "Failed to load legacy due balance")
		return
	}

	rows, err := d.DB.Query(c.Request.Context(), `
		SELECT i.id, i.invoice_no, i.invoice_date, i.original_amount,
			COALESCE(s.total, s.amt, 0), COALESCE(s.subtotal, 0),
			COALESCE(s.discount_amount, 0), COALESCE(s.discount_percent, 0),
			s.items_detail,
			COALESCE(latest_payment.bill_no, ''),
			COALESCE(latest_payment.amount, 0),
			COALESCE(latest_payment.round_off_amount, 0),
			COALESCE(latest_payment.method, ''),
			i.original_amount - COALESCE(SUM(a.amount), 0) + COALESCE(SUM(a.round_off_amount), 0) AS remaining_amount
		FROM due_invoices i
		JOIN sales_history s ON s.id = i.sale_id
		LEFT JOIN due_payment_allocations a ON a.due_invoice_id = i.id
		LEFT JOIN LATERAL (
			SELECT allocation.bill_no, allocation.amount, allocation.round_off_amount, payment.method
			FROM due_payment_allocations allocation
			JOIN due_payments payment ON payment.id = allocation.payment_id
			WHERE allocation.due_invoice_id = i.id
			ORDER BY allocation.installment_no DESC, allocation.id DESC
			LIMIT 1
		) latest_payment ON TRUE
		WHERE i.patient_ref = $1
		GROUP BY i.id, s.id, latest_payment.bill_no, latest_payment.amount,
			latest_payment.round_off_amount, latest_payment.method
		HAVING i.original_amount - COALESCE(SUM(a.amount), 0) + COALESCE(SUM(a.round_off_amount), 0) > 0
		ORDER BY i.invoice_date ASC, i.created_at ASC, i.id ASC
	`, patientRef)
	if err != nil {
		httpx.Internal(c, "Failed to list due invoices")
		return
	}
	defer rows.Close()
	for rows.Next() {
		var invoice dueInvoiceSummary
		var detailsJSON []byte
		if err := rows.Scan(
			&invoice.ID, &invoice.InvoiceNo, &invoice.Date, &invoice.OriginalAmount,
			&invoice.InvoiceTotal, &invoice.Subtotal, &invoice.DiscountAmount, &invoice.DiscountPercent,
			&detailsJSON, &invoice.LatestPaymentBillNo, &invoice.LatestPaymentAmount,
			&invoice.LatestPaymentRoundOffAmount, &invoice.LatestPaymentMethod, &invoice.RemainingAmount,
		); err != nil {
			httpx.Internal(c, "Failed to read due invoice")
			return
		}
		if err := json.Unmarshal(detailsJSON, &invoice.Items); err != nil {
			httpx.Internal(c, "Failed to parse due invoice items")
			return
		}
		summary.TotalOutstanding += invoice.RemainingAmount
		summary.Invoices = append(summary.Invoices, invoice)
	}
	if err := rows.Err(); err != nil {
		httpx.Internal(c, "Failed to read due invoices")
		return
	}
	summary.TotalOutstanding = roundCurrency(summary.TotalOutstanding + summary.LegacyBalance)
	httpx.OK(c, summary)
}

func (d *Deps) CreateDuePayment(c *gin.Context) {
	var in struct {
		PatientRef string          `json:"patientRef" binding:"required"`
		Payment    duePaymentInput `json:"payment" binding:"required"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.BadRequest(c, "Invalid due payment payload: "+err.Error())
		return
	}
	if strings.TrimSpace(in.PatientRef) == "" {
		httpx.BadRequest(c, "patientRef is required")
		return
	}
	if err := validateDuePayment(&in.Payment); err != nil {
		httpx.BadRequest(c, err.Error())
		return
	}

	tx, err := d.DB.Begin(c.Request.Context())
	if err != nil {
		httpx.Internal(c, "Failed to start due payment")
		return
	}
	defer tx.Rollback(c.Request.Context())

	receipt, err := applyDuePayment(
		c.Request.Context(), tx, in.PatientRef, in.Payment.Method, in.Payment.Allocations, middleware.EmployeeID(c),
	)
	if err != nil {
		respondDuePaymentError(c, err)
		return
	}
	if err := tx.Commit(c.Request.Context()); err != nil {
		httpx.Internal(c, "Failed to save due payment")
		return
	}
	d.Events.Publish("dueKhata")
	httpx.Created(c, receipt)
}

func createDueInvoice(ctx context.Context, tx pgx.Tx, saleID, patientRef, invoiceNo, invoiceDate string, amount float64) error {
	if err := validateDueInvoiceAmount(amount); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO due_invoices (sale_id, patient_ref, invoice_no, invoice_date, original_amount)
		VALUES ($1, $2, $3, $4, $5)
	`, saleID, patientRef, invoiceNo, invoiceDate, amount)
	return err
}

func validateDueInvoiceAmount(amount float64) error {
	if amount <= 0 || amount > 999999999999.99 || math.Abs(roundCurrency(amount)-amount) > 0.000001 {
		return fmt.Errorf("invoice due must be a positive amount with no more than two decimal places")
	}
	return nil
}

func syncPatientDueLedger(ctx context.Context, tx pgx.Tx, in *saleInput, patientRef string, balance float64) error {
	if balance <= 0.005 {
		_, err := tx.Exec(ctx, `DELETE FROM patients_due WHERE id = $1`, patientRef)
		return err
	}
	name := stringValue(in.Cust, stringValue(in.Patient, stringValue(in.Name, patientRef)))
	phone := stringValue(in.Phone, "")
	address := stringValue(in.Address, "")
	doctor := stringValue(in.Doctor, "")
	_, err := tx.Exec(ctx, `
		INSERT INTO patients_due (id, patient_id, name, phone, addr, doc, reason, due, last_date)
		VALUES ($1, $2, $3, $4, $5, $6, 'Outstanding invoice balance', $7, $8)
		ON CONFLICT (id) DO UPDATE SET
			patient_id = COALESCE(EXCLUDED.patient_id, patients_due.patient_id),
			name = COALESCE(NULLIF(EXCLUDED.name, ''), patients_due.name),
			phone = COALESCE(NULLIF(EXCLUDED.phone, ''), patients_due.phone),
			addr = COALESCE(NULLIF(EXCLUDED.addr, ''), patients_due.addr),
			doc = COALESCE(NULLIF(EXCLUDED.doc, ''), patients_due.doc),
			reason = EXCLUDED.reason,
			due = EXCLUDED.due,
			last_date = EXCLUDED.last_date,
			updated_at = now()
	`, patientRef, in.PatientID, name, phone, address, doctor, balance, in.Date)
	return err
}

func applyDuePayment(
	ctx context.Context,
	tx pgx.Tx,
	patientRef string,
	method string,
	allocations []duePaymentAllocationInput,
	employeeID string,
) (models.DuePaymentReceipt, error) {
	if err := validateDuePayment(&duePaymentInput{Method: method, Allocations: allocations}); err != nil {
		return models.DuePaymentReceipt{}, err
	}
	if err := lockDueAccount(ctx, tx, patientRef); err != nil {
		return models.DuePaymentReceipt{}, err
	}
	type validatedAllocation struct {
		kind           string
		invoiceID      string
		installmentNo  int64
		billNo         string
		amount         float64
		roundOffAmount float64
	}
	validated := make([]validatedAllocation, 0, len(allocations))
	total := 0.0
	orderedAllocations := append([]duePaymentAllocationInput(nil), allocations...)
	sort.Slice(orderedAllocations, func(i, j int) bool {
		if orderedAllocations[i].Kind != orderedAllocations[j].Kind {
			return orderedAllocations[i].Kind < orderedAllocations[j].Kind
		}
		return orderedAllocations[i].InvoiceID < orderedAllocations[j].InvoiceID
	})
	for _, allocation := range orderedAllocations {
		switch allocation.Kind {
		case "legacy":
			var remaining float64
			err := tx.QueryRow(ctx,
				`SELECT remaining_balance FROM patient_due_legacy WHERE patient_ref = $1 FOR UPDATE`,
				patientRef,
			).Scan(&remaining)
			if errors.Is(err, pgx.ErrNoRows) {
				return models.DuePaymentReceipt{}, duePaymentConflict("there is no unallocated legacy balance for this patient")
			}
			if err != nil {
				return models.DuePaymentReceipt{}, fmt.Errorf("failed to lock legacy balance: %w", err)
			}
			if allocation.Amount > remaining+0.005 {
				return models.DuePaymentReceipt{}, duePaymentConflict("payment exceeds the remaining unallocated legacy balance")
			}
		case "invoice":
			var originalAmount float64
			var invoiceNo string
			err := tx.QueryRow(ctx,
				`SELECT original_amount, invoice_no FROM due_invoices WHERE id = $1 AND patient_ref = $2 FOR UPDATE`,
				allocation.InvoiceID, patientRef,
			).Scan(&originalAmount, &invoiceNo)
			if errors.Is(err, pgx.ErrNoRows) {
				return models.DuePaymentReceipt{}, duePaymentConflict("a selected invoice was not found for this patient")
			}
			if err != nil {
				return models.DuePaymentReceipt{}, fmt.Errorf("failed to lock selected invoice: %w", err)
			}
			var amountPaid float64
			var roundOffTotal float64
			if err := tx.QueryRow(ctx,
				`SELECT COALESCE(SUM(amount), 0), COALESCE(SUM(round_off_amount), 0)
				 FROM due_payment_allocations WHERE due_invoice_id = $1`,
				allocation.InvoiceID,
			).Scan(&amountPaid, &roundOffTotal); err != nil {
				return models.DuePaymentReceipt{}, fmt.Errorf("failed to load invoice payments: %w", err)
			}
			remainingAmount := roundCurrency(originalAmount - amountPaid + roundOffTotal)
			balanceReduction := roundCurrency(allocation.Amount - allocation.RoundOffAmount)
			if balanceReduction > remainingAmount+0.005 {
				return models.DuePaymentReceipt{}, duePaymentConflict("payment exceeds the selected invoice's remaining balance")
			}
			var installmentNo int64
			if err := tx.QueryRow(ctx,
				`SELECT COALESCE(MAX(installment_no), 0) + 1 FROM due_payment_allocations WHERE due_invoice_id = $1`,
				allocation.InvoiceID,
			).Scan(&installmentNo); err != nil {
				return models.DuePaymentReceipt{}, fmt.Errorf("failed to number invoice payment: %w", err)
			}
			if strings.TrimSpace(invoiceNo) == "" {
				invoiceNo = "INV-" + allocation.InvoiceID
			}
			validated = append(validated, validatedAllocation{
				kind: allocation.Kind, invoiceID: allocation.InvoiceID, amount: allocation.Amount,
				roundOffAmount: allocation.RoundOffAmount,
				installmentNo:  installmentNo, billNo: formatDuePaymentBillNo(invoiceNo, installmentNo),
			})
			total = roundCurrency(total + allocation.Amount)
			continue
		}
		validated = append(validated, validatedAllocation{
			kind: allocation.Kind, invoiceID: allocation.InvoiceID, amount: allocation.Amount,
		})
		total = roundCurrency(total + allocation.Amount)
	}

	paymentID := uuid.NewString()
	if _, err := tx.Exec(ctx,
		`INSERT INTO due_payments (id, patient_ref, method, amount, employee_id) VALUES ($1, $2, $3, $4, NULLIF($5, ''))`,
		paymentID, patientRef, strings.TrimSpace(method), total, employeeID,
	); err != nil {
		return models.DuePaymentReceipt{}, fmt.Errorf("failed to record due payment: %w", err)
	}
	for _, allocation := range validated {
		if allocation.kind == "legacy" {
			if _, err := tx.Exec(ctx, `
				UPDATE patient_due_legacy
				SET remaining_balance = remaining_balance - $2, updated_at = now()
				WHERE patient_ref = $1
			`, patientRef, allocation.amount); err != nil {
				return models.DuePaymentReceipt{}, fmt.Errorf("failed to update legacy balance: %w", err)
			}
			if _, err := tx.Exec(ctx, `
				INSERT INTO due_payment_allocations (payment_id, legacy_patient_ref, amount)
				VALUES ($1, $2, $3)
			`, paymentID, patientRef, allocation.amount); err != nil {
				return models.DuePaymentReceipt{}, fmt.Errorf("failed to record legacy payment allocation: %w", err)
			}
			continue
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO due_payment_allocations
				(payment_id, due_invoice_id, amount, round_off_amount, installment_no, bill_no)
			VALUES ($1, $2, $3, $4, $5, $6)
		`, paymentID, allocation.invoiceID, allocation.amount, allocation.roundOffAmount,
			allocation.installmentNo, allocation.billNo); err != nil {
			return models.DuePaymentReceipt{}, fmt.Errorf("failed to record invoice payment allocation: %w", err)
		}
	}

	allocationResults := make([]models.DuePaymentAllocationResult, 0, len(validated))
	for _, allocation := range validated {
		result := models.DuePaymentAllocationResult{
			Kind: allocation.kind, InvoiceID: allocation.invoiceID, BillNo: allocation.billNo,
			Amount: allocation.amount, RoundOffAmount: allocation.roundOffAmount,
		}
		if allocation.kind == "legacy" {
			if err := tx.QueryRow(ctx,
				`SELECT remaining_balance FROM patient_due_legacy WHERE patient_ref = $1`,
				patientRef,
			).Scan(&result.RemainingAmount); err != nil {
				return models.DuePaymentReceipt{}, fmt.Errorf("failed to read remaining legacy balance: %w", err)
			}
		} else {
			if err := tx.QueryRow(ctx, `
				SELECT i.original_amount - COALESCE(SUM(a.amount), 0) + COALESCE(SUM(a.round_off_amount), 0)
				FROM due_invoices i
				LEFT JOIN due_payment_allocations a ON a.due_invoice_id = i.id
				WHERE i.id = $1
				GROUP BY i.id
			`, allocation.invoiceID).Scan(&result.RemainingAmount); err != nil {
				return models.DuePaymentReceipt{}, fmt.Errorf("failed to read remaining invoice balance: %w", err)
			}
		}
		allocationResults = append(allocationResults, result)
	}

	balance, err := outstandingDueBalance(ctx, tx, patientRef)
	if err != nil {
		return models.DuePaymentReceipt{}, err
	}
	if balance <= 0.005 {
		_, err = tx.Exec(ctx, `DELETE FROM patients_due WHERE id = $1`, patientRef)
	} else {
		_, err = tx.Exec(ctx, `
			UPDATE patients_due
			SET due = $2, last_date = to_char(CURRENT_DATE, 'YYYY-MM-DD'), updated_at = now()
			WHERE id = $1
		`, patientRef, balance)
	}
	if err != nil {
		return models.DuePaymentReceipt{}, fmt.Errorf("failed to update due-khata total: %w", err)
	}
	return models.DuePaymentReceipt{
		ID: paymentID, PatientRef: patientRef, Amount: total, Balance: balance, Allocations: allocationResults,
	}, nil
}

func formatDuePaymentBillNo(invoiceNo string, installmentNo int64) string {
	return fmt.Sprintf("%s-%d", strings.TrimSpace(invoiceNo), installmentNo)
}

func outstandingDueBalance(ctx context.Context, tx pgx.Tx, patientRef string) (float64, error) {
	var legacyBalance float64
	err := tx.QueryRow(ctx,
		`SELECT remaining_balance FROM patient_due_legacy WHERE patient_ref = $1`,
		patientRef,
	).Scan(&legacyBalance)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return 0, fmt.Errorf("failed to load legacy balance: %w", err)
	}
	var invoiceBalance float64
	if err := tx.QueryRow(ctx, `
		SELECT COALESCE(SUM(i.original_amount - COALESCE(a.paid, 0) + COALESCE(a.round_off, 0)), 0)
		FROM due_invoices i
		LEFT JOIN (
			SELECT due_invoice_id, SUM(amount) AS paid, SUM(round_off_amount) AS round_off
			FROM due_payment_allocations
			WHERE due_invoice_id IS NOT NULL
			GROUP BY due_invoice_id
		) a ON a.due_invoice_id = i.id
		WHERE i.patient_ref = $1
	`, patientRef).Scan(&invoiceBalance); err != nil {
		return 0, fmt.Errorf("failed to calculate outstanding invoice balances: %w", err)
	}
	return roundCurrency(legacyBalance + invoiceBalance), nil
}
