package handlers

import (
	"strings"
	"testing"

	"kinetirx/backend/internal/models"
)

func TestValidateReturnItemsAllowsRemainingQuantityAndAppliesOriginalDiscount(t *testing.T) {
	source := []models.SalesItemDetail{{
		LineID: "line-1", ItemID: "medicine-1", Batch: "B-1",
		Name: "Medicine A", Qty: 15, Price: 2,
	}}
	prior := []models.SalesItemDetail{{SourceLineID: "line-1", Qty: -5}}
	requested := []models.SalesItemDetail{{
		SourceLineID: "line-1", ItemID: "medicine-1", Batch: "B-1",
		Name: "Medicine A", Qty: -10, Price: 99,
	}}

	got, err := validateReturnItems(source, prior, requested, 20)
	if err != nil {
		t.Fatalf("validateReturnItems() error = %v", err)
	}
	if got[0].Price != 1.6 || got[0].Total != -16 {
		t.Fatalf("returned item price/total = %v/%v, want 1.6/-16", got[0].Price, got[0].Total)
	}
}

func TestValidateReturnItemsRejectsOverReturnAndWrongBatch(t *testing.T) {
	source := []models.SalesItemDetail{{
		LineID: "line-1", ItemID: "medicine-1", Batch: "B-1",
		Name: "Medicine A", Qty: 10, Price: 2,
	}}

	tests := []struct {
		name string
		item models.SalesItemDetail
		want string
	}{
		{
			name: "over return",
			item: models.SalesItemDetail{SourceLineID: "line-1", ItemID: "medicine-1", Batch: "B-1", Name: "Medicine A", Qty: -11},
			want: "exceeds",
		},
		{
			name: "wrong medicine",
			item: models.SalesItemDetail{SourceLineID: "line-1", ItemID: "medicine-2", Batch: "B-1", Name: "Medicine A", Qty: -1},
			want: "match the medicine",
		},
		{
			name: "wrong batch",
			item: models.SalesItemDetail{SourceLineID: "line-1", ItemID: "medicine-1", Batch: "B-2", Name: "Medicine A", Qty: -1},
			want: "match the original batch",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := validateReturnItems(source, nil, []models.SalesItemDetail{tt.item}, 0)
			if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("validateReturnItems() error = %v, want substring %q", err, tt.want)
			}
		})
	}
}

func TestValidateReturnItemsUsesLegacyLineIndexes(t *testing.T) {
	source := []models.SalesItemDetail{{Name: "Legacy Medicine", Qty: 10, Price: 1.25}}
	requested := []models.SalesItemDetail{{
		SourceLineID: "legacy:0", ItemID: "manually-matched-medicine",
		Batch: "CURRENT-BATCH", Name: "Legacy Medicine", Qty: -4,
	}}

	got, err := validateReturnItems(source, nil, requested, 0)
	if err != nil {
		t.Fatalf("validateReturnItems() error = %v", err)
	}
	if got[0].Total != -5 {
		t.Fatalf("returned total = %v, want -5", got[0].Total)
	}
}

func TestValidateReturnItemsRequiresAtLeastOneReturnLine(t *testing.T) {
	_, err := validateReturnItems(
		[]models.SalesItemDetail{{LineID: "line-1", Name: "Medicine A", Qty: 1, Price: 2}},
		nil,
		[]models.SalesItemDetail{{LineID: "replacement-1", Name: "Medicine B", Qty: 1, Price: 2}},
		0,
	)
	if err == nil || !strings.Contains(err.Error(), "at least one returned item") {
		t.Fatalf("validateReturnItems() error = %v, want return-line error", err)
	}
}

func TestNormalizeReturnSaleTotalsNetsExchangeAndSettlement(t *testing.T) {
	discountPercent := 10.0
	paidAmount := 40.0
	in := saleInput{
		ItemsDetail: []models.SalesItemDetail{
			{Qty: -1, Price: 50},
			{Qty: 1, Price: 100},
		},
		DiscountPercent: &discountPercent,
		PaidAmount:      &paidAmount,
	}

	if err := normalizeReturnSaleTotals(&in); err != nil {
		t.Fatalf("normalizeReturnSaleTotals() error = %v", err)
	}
	if *in.Subtotal != 50 || *in.DiscountAmount != 10 || *in.Total != 40 || *in.DueAmount != 0 {
		t.Fatalf("exchange totals = subtotal %v, discount %v, total %v, due %v; want 50, 10, 40, 0",
			*in.Subtotal, *in.DiscountAmount, *in.Total, *in.DueAmount)
	}
}

func TestNormalizeReturnSaleTotalsRejectsSettlementOppositeToBalance(t *testing.T) {
	paidAmount := 10.0
	in := saleInput{
		ItemsDetail: []models.SalesItemDetail{{Qty: -1, Price: 10, Total: -10}},
		PaidAmount:  &paidAmount,
	}

	if err := normalizeReturnSaleTotals(&in); err == nil {
		t.Fatal("normalizeReturnSaleTotals() accepted a positive payment against a refund")
	}
}

func TestValidateDuePaymentRequiresExplicitValidAllocations(t *testing.T) {
	tests := []struct {
		name    string
		input   *duePaymentInput
		wantErr bool
	}{
		{
			name: "invoice and legacy allocations",
			input: &duePaymentInput{
				Method: "Cash",
				Allocations: []duePaymentAllocationInput{
					{Kind: "invoice", InvoiceID: "due-1", Amount: 12.5},
					{Kind: "legacy", Amount: 4},
				},
			},
		},
		{
			name: "invoice round-off down",
			input: &duePaymentInput{
				Method: "Cash",
				Allocations: []duePaymentAllocationInput{
					{Kind: "invoice", InvoiceID: "due-1", Amount: 100, RoundOffAmount: -0.25},
				},
			},
		},
		{
			name: "invoice round-off up",
			input: &duePaymentInput{
				Method: "Cash",
				Allocations: []duePaymentAllocationInput{
					{Kind: "invoice", InvoiceID: "due-1", Amount: 101, RoundOffAmount: 0.25},
				},
			},
		},
		{
			name: "duplicate invoice",
			input: &duePaymentInput{
				Method: "Cash",
				Allocations: []duePaymentAllocationInput{
					{Kind: "invoice", InvoiceID: "due-1", Amount: 5},
					{Kind: "invoice", InvoiceID: "due-1", Amount: 2},
				},
			},
			wantErr: true,
		},
		{
			name: "fractional paise",
			input: &duePaymentInput{
				Method: "Cash",
				Allocations: []duePaymentAllocationInput{
					{Kind: "legacy", Amount: 1.005},
				},
			},
			wantErr: true,
		},
		{
			name: "round-off does not match nearest whole amount",
			input: &duePaymentInput{
				Method: "Cash",
				Allocations: []duePaymentAllocationInput{
					{Kind: "invoice", InvoiceID: "due-1", Amount: 100.5, RoundOffAmount: 0.25},
				},
			},
			wantErr: true,
		},
		{
			name: "legacy balance rejects round-off",
			input: &duePaymentInput{
				Method: "Cash",
				Allocations: []duePaymentAllocationInput{
					{Kind: "legacy", Amount: 100, RoundOffAmount: -0.25},
				},
			},
			wantErr: true,
		},
		{
			name:    "no allocations",
			input:   &duePaymentInput{Method: "Cash"},
			wantErr: true,
		},
		{
			name: "total exceeds supported amount",
			input: &duePaymentInput{
				Method: "Cash",
				Allocations: []duePaymentAllocationInput{
					{Kind: "invoice", InvoiceID: "due-1", Amount: 999999999999.99},
					{Kind: "invoice", InvoiceID: "due-2", Amount: 0.01},
				},
			},
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := validateDuePayment(tt.input)
			if (err != nil) != tt.wantErr {
				t.Fatalf("validateDuePayment() error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}

func TestInvoiceAndPaymentBillNumbersAreSequential(t *testing.T) {
	if got := formatSalesInvoiceNumber(1); got != "INV-1" {
		t.Fatalf("formatSalesInvoiceNumber(1) = %q, want %q", got, "INV-1")
	}
	if got := formatSalesInvoiceNumber(2); got != "INV-2" {
		t.Fatalf("formatSalesInvoiceNumber(2) = %q, want %q", got, "INV-2")
	}
	if got := formatDuePaymentBillNo("INV-1", 1); got != "INV-1-1" {
		t.Fatalf("first installment bill number = %q, want %q", got, "INV-1-1")
	}
	if got := formatDuePaymentBillNo("INV-1", 2); got != "INV-1-2" {
		t.Fatalf("second installment bill number = %q, want %q", got, "INV-1-2")
	}
}
