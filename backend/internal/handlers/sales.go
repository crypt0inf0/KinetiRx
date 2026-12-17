package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"kinetirx/backend/internal/httpx"
	"kinetirx/backend/internal/middleware"
	"kinetirx/backend/internal/models"
)

type saleInput struct {
	ID                string                   `json:"id"`
	Inv               *string                  `json:"inv"`
	InvoiceNo         *string                  `json:"invoiceNo"`
	Date              string                   `json:"date" binding:"required"`
	Cust              *string                  `json:"cust"`
	Name              *string                  `json:"name"`
	Patient           *string                  `json:"patient"`
	PatientID         *string                  `json:"patientId"`
	PatientRef        *string                  `json:"patientRef"`
	PatientProfile    *patientInput            `json:"patientProfile"`
	DuePayment        *duePaymentInput         `json:"duePayment"`
	ReturnOfSaleID    *string                  `json:"returnOfSaleId"`
	ReturnOfInvoiceNo *string                  `json:"returnOfInvoiceNo"`
	Phone             *string                  `json:"phone"`
	Items             *string                  `json:"items"`
	Qty               *string                  `json:"qty"`
	Amt               *float64                 `json:"amt"`
	Total             *float64                 `json:"total"`
	Mode              string                   `json:"mode" binding:"required"`
	ItemsDetail       []models.SalesItemDetail `json:"itemsDetail"`
	Subtotal          *float64                 `json:"subtotal"`
	DiscountAmount    *float64                 `json:"discountAmount"`
	DiscountPercent   *float64                 `json:"discountPercent"`
	Doctor            *string                  `json:"doctor"`
	Address           *string                  `json:"address"`
	AgeGender         *string                  `json:"ageGender"`
	PaidAmount        *float64                 `json:"paidAmount"`
	DueAmount         *float64                 `json:"dueAmount"`
}

const saleColumns = `id, inv, invoice_no, date, cust, name, patient, patient_id, patient_ref, return_of_sale_id, return_of_invoice_no, phone, items, qty, amt, total, mode,
	items_detail, subtotal, discount_amount, discount_percent, doctor, address, age_gender, paid_amount, due_amount, created_at, updated_at`

func reserveSalesInvoiceNumber(ctx context.Context, tx pgx.Tx) (string, error) {
	var number int64
	if err := tx.QueryRow(ctx, `SELECT nextval('sales_invoice_number_seq')`).Scan(&number); err != nil {
		return "", fmt.Errorf("failed to reserve sales invoice number: %w", err)
	}
	return formatSalesInvoiceNumber(number), nil
}

func formatSalesInvoiceNumber(number int64) string {
	return fmt.Sprintf("INV-%d", number)
}

func scanSale(row pgx.Row) (models.SalesRecord, error) {
	var s models.SalesRecord
	err := row.Scan(&s.ID, &s.Inv, &s.InvoiceNo, &s.Date, &s.Cust, &s.Name, &s.Patient, &s.PatientID, &s.PatientRef,
		&s.ReturnOfSaleID, &s.ReturnOfInvoiceNo, &s.Phone, &s.Items, &s.Qty, &s.Amt, &s.Total, &s.Mode, &s.ItemsDetail, &s.Subtotal,
		&s.DiscountAmount, &s.DiscountPercent, &s.Doctor,
		&s.Address, &s.AgeGender, &s.PaidAmount, &s.DueAmount, &s.CreatedAt, &s.UpdatedAt)
	return s, err
}

// ListSales handles GET /api/sales. Supports optional ?date=YYYY-MM-DD and
// ?patientId= filters used by the daily-sales register and patient history views.
func (d *Deps) ListSales(c *gin.Context) {
	date := c.Query("date")
	patientID := c.Query("patientId")

	query := `SELECT ` + saleColumns + ` FROM sales_history WHERE ($1 = '' OR date = $1) AND ($2 = '' OR patient_id = $2) ORDER BY created_at DESC`
	rows, err := d.DB.Query(c.Request.Context(), query, date, patientID)
	if err != nil {
		httpx.Internal(c, "Failed to list sales")
		return
	}
	defer rows.Close()

	out := []models.SalesRecord{}
	for rows.Next() {
		s, err := scanSale(rows)
		if err != nil {
			httpx.Internal(c, "Failed to read sale row")
			return
		}
		out = append(out, s)
	}
	httpx.OK(c, out)
}

// GetSale handles GET /api/sales/:id.
func (d *Deps) GetSale(c *gin.Context) {
	row := d.DB.QueryRow(c.Request.Context(), `SELECT `+saleColumns+` FROM sales_history WHERE id = $1`, c.Param("id"))
	s, err := scanSale(row)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.NotFound(c, "Sale not found")
		return
	}
	if err != nil {
		httpx.Internal(c, "Failed to load sale")
		return
	}
	httpx.OK(c, s)
}

// CreateSale handles POST /api/sales. Sales are append-only: there is no
// update/delete route, matching how POS invoices work in the real business
// (corrections are new records, e.g. returns), which also gives a reliable audit trail.
func (d *Deps) CreateSale(c *gin.Context) {
	var in saleInput
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.BadRequest(c, "Invalid sale payload: "+err.Error())
		return
	}
	if in.ItemsDetail == nil {
		in.ItemsDetail = []models.SalesItemDetail{}
	}
	if err := validateDuePayment(in.DuePayment); err != nil {
		httpx.BadRequest(c, err.Error())
		return
	}
	if in.ReturnOfSaleID != nil && in.DuePayment != nil {
		httpx.BadRequest(c, "Previous due balances cannot be settled as part of a return")
		return
	}
	if in.PatientProfile != nil {
		if in.ReturnOfSaleID != nil {
			httpx.BadRequest(c, "Patient profiles can only be created during a new sale")
			return
		}
		if in.PatientRef == nil || *in.PatientRef == "" ||
			in.PatientProfile.ID == "" || in.PatientProfile.ID != *in.PatientRef {
			httpx.BadRequest(c, "Patient profile ID must match the sale patient reference")
			return
		}
		if in.PatientID != nil && *in.PatientID != in.PatientProfile.ID {
			httpx.BadRequest(c, "Patient profile ID must match the sale patient ID")
			return
		}
	}
	if in.ReturnOfSaleID == nil {
		for _, item := range in.ItemsDetail {
			if item.Qty < 0 {
				httpx.BadRequest(c, "Returned items must reference their original invoice")
				return
			}
		}
	} else {
		d.createReturnSale(c, &in)
		return
	}
	if in.DueAmount != nil && *in.DueAmount > 0.005 {
		if err := validateDueInvoiceAmount(*in.DueAmount); err != nil {
			httpx.BadRequest(c, err.Error())
			return
		}
	}

	id := in.ID
	if id == "" {
		id = uuid.NewString()
	}

	tx, err := d.DB.Begin(c.Request.Context())
	if err != nil {
		httpx.Internal(c, "Failed to start sale transaction")
		return
	}
	defer tx.Rollback(c.Request.Context())
	if in.PatientRef != nil && *in.PatientRef != "" {
		if err := lockDueAccount(c.Request.Context(), tx, *in.PatientRef); err != nil {
			httpx.Internal(c, "Failed to lock patient due account")
			return
		}
	}
	invoiceNo, err := reserveSalesInvoiceNumber(c.Request.Context(), tx)
	if err != nil {
		httpx.Internal(c, "Failed to reserve sales invoice number")
		return
	}
	in.Inv = &invoiceNo
	in.InvoiceNo = &invoiceNo
	if in.PatientProfile != nil {
		reason := "Regular Counter Purchase"
		if in.DueAmount != nil && *in.DueAmount > 0.005 {
			reason = fmt.Sprintf("Bill #%s Pending Dues", invoiceNo)
		}
		in.PatientProfile.Reason = &reason
	}
	patientProfileCreated := false
	if in.PatientProfile != nil {
		patient, created, err := createPOSPatientProfileInTx(c.Request.Context(), tx, in.PatientProfile)
		if err != nil {
			var conflict patientProfileConflictError
			if errors.As(err, &conflict) {
				httpx.Conflict(c, conflict.Error())
			} else {
				httpx.Internal(c, "Failed to create patient profile during checkout")
			}
			return
		}
		in.PatientID = &patient.ID
		patientProfileCreated = created
	}

	const q = `
		INSERT INTO sales_history (id, inv, invoice_no, date, cust, name, patient, patient_id, patient_ref, return_of_sale_id, return_of_invoice_no, phone, items, qty, amt,
			total, mode, items_detail, subtotal, discount_amount, discount_percent, doctor, address, age_gender, paid_amount, due_amount)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)
		RETURNING ` + saleColumns

	row := tx.QueryRow(c.Request.Context(), q, id, in.Inv, in.InvoiceNo, in.Date, in.Cust, in.Name, in.Patient,
		in.PatientID, in.PatientRef, in.ReturnOfSaleID, in.ReturnOfInvoiceNo, in.Phone, in.Items, in.Qty, in.Amt, in.Total, in.Mode, in.ItemsDetail, in.Subtotal,
		in.DiscountAmount, in.DiscountPercent, in.Doctor, in.Address, in.AgeGender, in.PaidAmount, in.DueAmount)
	s, err := scanSale(row)
	if err != nil {
		httpx.Conflict(c, "Failed to create sale (id may already exist, or patientId does not reference an existing patient): "+err.Error())
		return
	}
	if patientProfileCreated {
		s.PatientProfileCreated = true
	}
	if in.DueAmount != nil && *in.DueAmount > 0.005 && in.PatientRef != nil && *in.PatientRef != "" {
		if err := createDueInvoice(c.Request.Context(), tx, id, *in.PatientRef, stringValue(in.InvoiceNo, stringValue(in.Inv, "")), in.Date, *in.DueAmount); err != nil {
			httpx.Internal(c, "Failed to register invoice balance")
			return
		}
	}
	if in.DuePayment != nil {
		if in.PatientRef == nil || *in.PatientRef == "" {
			httpx.BadRequest(c, "A patient reference is required to settle previous due bills")
			return
		}
		receipt, err := applyDuePayment(c.Request.Context(), tx, *in.PatientRef, in.DuePayment.Method, in.DuePayment.Allocations, middleware.EmployeeID(c))
		if err != nil {
			respondDuePaymentError(c, err)
			return
		}
		s.DuePayment = &receipt
	}
	if in.PatientRef != nil && *in.PatientRef != "" {
		balance, err := outstandingDueBalance(c.Request.Context(), tx, *in.PatientRef)
		if err != nil {
			httpx.Internal(c, "Failed to calculate patient balance")
			return
		}
		if err := syncPatientDueLedger(c.Request.Context(), tx, &in, *in.PatientRef, balance); err != nil {
			httpx.Internal(c, "Failed to update patient due balance")
			return
		}
	}
	if err := tx.Commit(c.Request.Context()); err != nil {
		httpx.Internal(c, "Failed to save sale and due payment")
		return
	}
	d.Events.Publish("sales")
	if patientProfileCreated {
		d.Events.Publish("patients")
	}
	if (in.DueAmount != nil && *in.DueAmount > 0.005) || in.DuePayment != nil {
		d.Events.Publish("dueKhata")
	}
	httpx.Created(c, s)
}

func sourceSaleLineID(item models.SalesItemDetail, index int) string {
	if item.LineID != "" {
		return item.LineID
	}
	return fmt.Sprintf("legacy:%d", index)
}

func roundCurrency(value float64) float64 {
	return math.Round(value*100) / 100
}

func validateReturnItems(
	sourceItems []models.SalesItemDetail,
	priorReturns []models.SalesItemDetail,
	returnItems []models.SalesItemDetail,
	sourceDiscountPercent float64,
) ([]models.SalesItemDetail, error) {
	remaining := make(map[string]float64, len(sourceItems))
	sourceByID := make(map[string]models.SalesItemDetail, len(sourceItems))
	for index, item := range sourceItems {
		if item.Qty > 0 {
			lineID := sourceSaleLineID(item, index)
			remaining[lineID] = item.Qty
			sourceByID[lineID] = item
		}
	}
	for _, item := range priorReturns {
		if item.Qty < 0 && item.SourceLineID != "" {
			remaining[item.SourceLineID] -= math.Abs(item.Qty)
		}
	}

	hasReturnedItem := false
	validatedItems := append([]models.SalesItemDetail(nil), returnItems...)
	for index, item := range validatedItems {
		if item.Qty >= 0 {
			continue
		}
		hasReturnedItem = true
		if item.SourceLineID == "" {
			return nil, fmt.Errorf("returned item %q does not reference an original invoice line", item.Name)
		}
		available, exists := remaining[item.SourceLineID]
		if !exists {
			return nil, fmt.Errorf("returned item %q is not on the original invoice", item.Name)
		}
		quantity := math.Abs(item.Qty)
		if quantity > available+0.000001 {
			return nil, fmt.Errorf("return quantity for %q exceeds the remaining invoiced quantity", item.Name)
		}
		sourceItem := sourceByID[item.SourceLineID]
		if sourceItem.ItemID != "" && item.ItemID != sourceItem.ItemID {
			return nil, fmt.Errorf("returned item %q must match the medicine from the original invoice", item.Name)
		}
		if sourceItem.Batch != "" && item.Batch != sourceItem.Batch {
			return nil, fmt.Errorf("returned item %q must match the original batch", item.Name)
		}
		validatedItems[index].Name = sourceItem.Name
		validatedItems[index].Price = sourceItem.Price * (1 - sourceDiscountPercent/100)
		validatedItems[index].Total = roundCurrency(item.Qty * validatedItems[index].Price)
		remaining[item.SourceLineID] = available - quantity
	}
	if !hasReturnedItem {
		return nil, fmt.Errorf("return transactions must include at least one returned item")
	}
	return validatedItems, nil
}

func (d *Deps) createReturnSale(c *gin.Context, in *saleInput) {
	if in.ReturnOfSaleID == nil || *in.ReturnOfSaleID == "" {
		httpx.BadRequest(c, "Original invoice is required for a return")
		return
	}

	tx, err := d.DB.Begin(c.Request.Context())
	if err != nil {
		httpx.Internal(c, "Failed to start return transaction")
		return
	}
	defer tx.Rollback(c.Request.Context())
	if in.PatientRef != nil && *in.PatientRef != "" {
		if err := lockDueAccount(c.Request.Context(), tx, *in.PatientRef); err != nil {
			httpx.Internal(c, "Failed to lock patient due account")
			return
		}
	}

	var sourceJSON []byte
	var sourceDiscountPercent float64
	var sourceInvoiceNo string
	err = tx.QueryRow(c.Request.Context(),
		`SELECT items_detail, COALESCE(discount_percent, 0), COALESCE(invoice_no, inv, '') FROM sales_history WHERE id = $1 FOR UPDATE`,
		*in.ReturnOfSaleID,
	).Scan(&sourceJSON, &sourceDiscountPercent, &sourceInvoiceNo)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.NotFound(c, "Original invoice not found")
		return
	}
	if err != nil {
		httpx.Internal(c, "Failed to load original invoice")
		return
	}
	if in.ReturnOfInvoiceNo == nil || *in.ReturnOfInvoiceNo == "" {
		in.ReturnOfInvoiceNo = &sourceInvoiceNo
	}

	var sourceItems []models.SalesItemDetail
	if err := json.Unmarshal(sourceJSON, &sourceItems); err != nil {
		httpx.Internal(c, "Failed to read original invoice items")
		return
	}
	var priorReturns []models.SalesItemDetail
	rows, err := tx.Query(c.Request.Context(),
		`SELECT items_detail FROM sales_history WHERE return_of_sale_id = $1`,
		*in.ReturnOfSaleID,
	)
	if err != nil {
		httpx.Internal(c, "Failed to load previous returns")
		return
	}
	for rows.Next() {
		var detailsJSON []byte
		if err := rows.Scan(&detailsJSON); err != nil {
			rows.Close()
			httpx.Internal(c, "Failed to read previous return items")
			return
		}
		var details []models.SalesItemDetail
		if err := json.Unmarshal(detailsJSON, &details); err != nil {
			rows.Close()
			httpx.Internal(c, "Failed to parse previous return items")
			return
		}
		priorReturns = append(priorReturns, details...)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		httpx.Internal(c, "Failed to read previous returns")
		return
	}
	rows.Close()

	validatedItems, err := validateReturnItems(sourceItems, priorReturns, in.ItemsDetail, sourceDiscountPercent)
	if err != nil {
		httpx.Conflict(c, err.Error())
		return
	}
	in.ItemsDetail = validatedItems
	if err := normalizeReturnSaleTotals(in); err != nil {
		httpx.BadRequest(c, err.Error())
		return
	}
	if in.DueAmount != nil && *in.DueAmount > 0.005 {
		if err := validateDueInvoiceAmount(*in.DueAmount); err != nil {
			httpx.BadRequest(c, err.Error())
			return
		}
	}

	invoiceNo, err := reserveSalesInvoiceNumber(c.Request.Context(), tx)
	if err != nil {
		httpx.Internal(c, "Failed to reserve return invoice number")
		return
	}
	in.Inv = &invoiceNo
	in.InvoiceNo = &invoiceNo

	id := in.ID
	if id == "" {
		id = uuid.NewString()
	}
	const q = `
		INSERT INTO sales_history (id, inv, invoice_no, date, cust, name, patient, patient_id, patient_ref, return_of_sale_id, return_of_invoice_no, phone, items, qty, amt,
			total, mode, items_detail, subtotal, discount_amount, discount_percent, doctor, address, age_gender, paid_amount, due_amount)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)
		RETURNING ` + saleColumns
	row := tx.QueryRow(c.Request.Context(), q, id, in.Inv, in.InvoiceNo, in.Date, in.Cust, in.Name, in.Patient,
		in.PatientID, in.PatientRef, in.ReturnOfSaleID, in.ReturnOfInvoiceNo, in.Phone, in.Items, in.Qty, in.Amt, in.Total, in.Mode, in.ItemsDetail,
		in.Subtotal, in.DiscountAmount, in.DiscountPercent, in.Doctor, in.Address, in.AgeGender, in.PaidAmount, in.DueAmount)
	s, err := scanSale(row)
	if err != nil {
		httpx.Conflict(c, "Failed to create return (invoice may already exist): "+err.Error())
		return
	}
	if in.DueAmount != nil && *in.DueAmount > 0.005 && in.PatientRef != nil && *in.PatientRef != "" {
		if err := createDueInvoice(c.Request.Context(), tx, id, *in.PatientRef, stringValue(in.InvoiceNo, stringValue(in.Inv, "")), in.Date, *in.DueAmount); err != nil {
			httpx.Internal(c, "Failed to register invoice balance")
			return
		}
	}
	if in.PatientRef != nil && *in.PatientRef != "" {
		balance, err := outstandingDueBalance(c.Request.Context(), tx, *in.PatientRef)
		if err != nil {
			httpx.Internal(c, "Failed to calculate patient balance")
			return
		}
		if err := syncPatientDueLedger(c.Request.Context(), tx, in, *in.PatientRef, balance); err != nil {
			httpx.Internal(c, "Failed to update patient due balance")
			return
		}
	}
	if err := tx.Commit(c.Request.Context()); err != nil {
		httpx.Internal(c, "Failed to save return")
		return
	}

	d.Events.Publish("sales")
	if in.DueAmount != nil && *in.DueAmount > 0.005 {
		d.Events.Publish("dueKhata")
	}
	httpx.Created(c, s)
}

func stringValue(value *string, fallback string) string {
	if value == nil {
		return fallback
	}
	return *value
}

func normalizeReturnSaleTotals(in *saleInput) error {
	discountPercent := 0.0
	if in.DiscountPercent != nil {
		discountPercent = *in.DiscountPercent
	}
	if discountPercent < 0 || discountPercent > 100 {
		return fmt.Errorf("discountPercent must be between 0 and 100")
	}

	var subtotal float64
	var positiveSubtotal float64
	for index := range in.ItemsDetail {
		item := &in.ItemsDetail[index]
		item.Total = roundCurrency(item.Qty * item.Price)
		subtotal += item.Total
		if item.Qty > 0 {
			positiveSubtotal += item.Total
		}
	}
	subtotal = roundCurrency(subtotal)
	discountAmount := roundCurrency(positiveSubtotal * discountPercent / 100)
	total := roundCurrency(subtotal - discountAmount)

	paidAmount := 0.0
	if in.PaidAmount != nil {
		paidAmount = *in.PaidAmount
	}
	if math.Abs(paidAmount) > math.Abs(total)+0.005 ||
		(total > 0 && paidAmount < 0) ||
		(total < 0 && paidAmount > 0) ||
		(math.Abs(total) < 0.005 && math.Abs(paidAmount) > 0.005) {
		return fmt.Errorf("paidAmount must settle no more than the return/exchange balance")
	}
	dueAmount := roundCurrency(total - paidAmount)

	in.Subtotal = &subtotal
	in.DiscountAmount = &discountAmount
	in.Total = &total
	in.Amt = &total
	in.PaidAmount = &paidAmount
	in.DueAmount = &dueAmount
	return nil
}
