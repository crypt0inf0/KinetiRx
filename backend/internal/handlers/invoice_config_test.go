package handlers

import (
	"strings"
	"testing"
)

func TestNormalizeEnabledPrinterFormatsDefaultsAndNormalizes(t *testing.T) {
	defaults, err := normalizeEnabledPrinterFormats(nil)
	if err != nil {
		t.Fatalf("normalizeEnabledPrinterFormats(nil) error = %v", err)
	}
	if strings.Join(defaults, ",") != "thermal_80mm,thermal_58mm,a4" {
		t.Fatalf("default formats = %v", defaults)
	}

	selected, err := normalizeEnabledPrinterFormats([]string{"a4", "thermal_58mm", "a4"})
	if err != nil {
		t.Fatalf("normalizeEnabledPrinterFormats() error = %v", err)
	}
	if strings.Join(selected, ",") != "thermal_58mm,a4" {
		t.Fatalf("normalized formats = %v, want [thermal_58mm a4]", selected)
	}
}

func TestNormalizeEnabledPrinterFormatsRejectsEmptyAndUnsupportedValues(t *testing.T) {
	for _, formats := range [][]string{{}, {"letter"}} {
		if _, err := normalizeEnabledPrinterFormats(formats); err == nil {
			t.Fatalf("normalizeEnabledPrinterFormats(%v) expected an error", formats)
		}
	}
}
