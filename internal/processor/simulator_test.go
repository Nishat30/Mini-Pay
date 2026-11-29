package processor_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/minipay/minipay/internal/processor"
)

func TestSimulator_DeterministicFail(t *testing.T) {
	sim := processor.NewSimulatorWithConfig(processor.SimulatorConfig{
		FailAmountSuffix: 99,
		SlowAmountSuffix: 98,
		SlowDelay:        10 * time.Millisecond,
		MinDelay:         0,
		MaxDelay:         0,
	})

	ctx := context.Background()

	// 1099 ends in 99 -> card_declined
	res, err := sim.Charge(ctx, processor.ChargeRequest{
		PaymentID: "pay_1",
		Amount:    1099,
		Currency:  "usd",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if res.Success {
		t.Fatalf("expected failure for amount ending in 99, got success")
	}
	if res.FailureCode != "card_declined" {
		t.Fatalf("expected failure code card_declined, got %s", res.FailureCode)
	}
}

func TestSimulator_DeterministicSlow(t *testing.T) {
	sim := processor.NewSimulatorWithConfig(processor.SimulatorConfig{
		FailAmountSuffix: 99,
		SlowAmountSuffix: 98,
		SlowDelay:        50 * time.Millisecond,
		MinDelay:         0,
		MaxDelay:         0,
	})

	ctx := context.Background()
	start := time.Now()

	// 1098 ends in 98 -> slow delay then success
	res, err := sim.Charge(ctx, processor.ChargeRequest{
		PaymentID: "pay_2",
		Amount:    1098,
		Currency:  "usd",
	})
	elapsed := time.Since(start)

	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !res.Success {
		t.Fatalf("expected success for amount ending in 98, got failure: %s", res.FailureCode)
	}
	if elapsed < 40*time.Millisecond {
		t.Fatalf("expected slow delay of at least 40ms, got %v", elapsed)
	}
	if !strings.HasPrefix(res.ProcessorRef, "sim_ch_") {
		t.Fatalf("expected valid processor ref, got %s", res.ProcessorRef)
	}
}

func TestSimulator_DeterministicSuccess(t *testing.T) {
	sim := processor.NewSimulatorWithConfig(processor.SimulatorConfig{
		FailAmountSuffix: 99,
		SlowAmountSuffix: 98,
		SlowDelay:        10 * time.Millisecond,
		MinDelay:         5 * time.Millisecond,
		MaxDelay:         15 * time.Millisecond,
	})

	ctx := context.Background()

	// 2500 ends in 00 -> normal success with short delay
	res, err := sim.Charge(ctx, processor.ChargeRequest{
		PaymentID: "pay_3",
		Amount:    2500,
		Currency:  "usd",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !res.Success {
		t.Fatalf("expected success, got failure: %s", res.FailureCode)
	}
	if !strings.HasPrefix(res.ProcessorRef, "sim_ch_") {
		t.Fatalf("expected valid processor ref, got %s", res.ProcessorRef)
	}
}

func TestSimulator_SimulateOverrides(t *testing.T) {
	sim := processor.NewSimulatorWithConfig(processor.SimulatorConfig{
		FailAmountSuffix: 99,
		SlowAmountSuffix: 98,
		MinDelay:         0,
		MaxDelay:         0,
	})

	ctx := context.Background()

	// Explicit decline override on amount ending in 00
	res, err := sim.Charge(ctx, processor.ChargeRequest{
		PaymentID: "pay_4",
		Amount:    1000,
		Currency:  "usd",
		Simulate:  "decline",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if res.Success || res.FailureCode != "card_declined" {
		t.Fatalf("expected card_declined, got %+v", res)
	}

	// Network error
	res, err = sim.Charge(ctx, processor.ChargeRequest{
		PaymentID: "pay_5",
		Amount:    1000,
		Currency:  "usd",
		Simulate:  "network_error",
	})
	if err != processor.ErrNetworkTimeout {
		t.Fatalf("expected ErrNetworkTimeout, got %v", err)
	}
	if res.Success || !res.Retryable {
		t.Fatalf("expected retryable failure, got %+v", res)
	}
}

func TestSimulator_ContextCancellation(t *testing.T) {
	sim := processor.NewSimulatorWithConfig(processor.SimulatorConfig{
		FailAmountSuffix: 99,
		SlowAmountSuffix: 98,
		SlowDelay:        5 * time.Second,
	})

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()

	_, err := sim.Charge(ctx, processor.ChargeRequest{
		PaymentID: "pay_6",
		Amount:    1098,
		Currency:  "usd",
	})
	if err == nil || err != context.DeadlineExceeded {
		t.Fatalf("expected context.DeadlineExceeded, got %v", err)
	}
}

