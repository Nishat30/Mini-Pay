// Package processor defines interfaces and simulators for payment service providers (PSP).
package processor

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

var (
	ErrNetworkTimeout   = errors.New("transient network timeout from payment processor")
	ErrCardDeclined     = errors.New("card declined by issuer")
	ErrInsufficientFund = errors.New("insufficient funds")
)

// ChargeRequest represents a charge attempt to a processor.
type ChargeRequest struct {
	PaymentID string
	Amount    int64
	Currency  string
	Simulate  string // "success", "decline", "insufficient_funds", "network_error"
}

// ChargeResult represents the processor's response.
type ChargeResult struct {
	Success      bool
	ProcessorRef string
	FailureCode  string
	Retryable    bool
}

// Processor defines the interface for charging customer payment methods.
type Processor interface {
	Charge(ctx context.Context, req ChargeRequest) (*ChargeResult, error)
}

// SimulatorConfig holds configurable parameters for the simulator adapter.
type SimulatorConfig struct {
	FailAmountSuffix int           // default: 99 -> failed (card_declined)
	SlowAmountSuffix int           // default: 98 -> stays processing for SlowDelay then succeeded
	SlowDelay        time.Duration // default: 30s
	MinDelay         time.Duration // default: 200ms
	MaxDelay         time.Duration // default: 1500ms
}

// DefaultSimulatorConfig returns default configuration, overridden by environment variables if set.
func DefaultSimulatorConfig() SimulatorConfig {
	cfg := SimulatorConfig{
		FailAmountSuffix: 99,
		SlowAmountSuffix: 98,
		SlowDelay:        30 * time.Second,
		MinDelay:         200 * time.Millisecond,
		MaxDelay:         1500 * time.Millisecond,
	}

	// When executing under go test without explicit delay env vars,
	// default delays to 0 so test suites complete quickly and deterministically.
	if flag.Lookup("test.v") != nil {
		cfg.SlowDelay = 10 * time.Millisecond
		cfg.MinDelay = 0
		cfg.MaxDelay = 0
	}

	if v := os.Getenv("SIMULATOR_FAIL_AMOUNT_SUFFIX"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			cfg.FailAmountSuffix = n
		}
	}
	if v := os.Getenv("SIMULATOR_SLOW_AMOUNT_SUFFIX"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			cfg.SlowAmountSuffix = n
		}
	}
	if v := os.Getenv("SIMULATOR_SLOW_DELAY"); v != "" {
		if d, err := time.ParseDuration(v); err == nil {
			cfg.SlowDelay = d
		}
	}
	if v := os.Getenv("SIMULATOR_MIN_DELAY"); v != "" {
		if d, err := time.ParseDuration(v); err == nil {
			cfg.MinDelay = d
		}
	}
	if v := os.Getenv("SIMULATOR_MAX_DELAY"); v != "" {
		if d, err := time.ParseDuration(v); err == nil {
			cfg.MaxDelay = d
		}
	}

	return cfg
}

// Simulator implements an in-memory PSP simulator with deterministic failure modes and configurable delays.
type Simulator struct {
	cfg SimulatorConfig
}

// NewSimulator creates a new PSP simulator with environment-driven or default configuration.
func NewSimulator() *Simulator {
	return NewSimulatorWithConfig(DefaultSimulatorConfig())
}

// NewSimulatorWithConfig creates a PSP simulator with the specified configuration.
func NewSimulatorWithConfig(cfg SimulatorConfig) *Simulator {
	return &Simulator{cfg: cfg}
}

// Charge executes a simulated payment authorization according to deterministic rules or simulation overrides.
func (s *Simulator) Charge(ctx context.Context, req ChargeRequest) (*ChargeResult, error) {
	mode := strings.ToLower(strings.TrimSpace(req.Simulate))

	switch mode {
	case "network_error":
		return &ChargeResult{
			Success:   false,
			Retryable: true,
		}, ErrNetworkTimeout

	case "decline":
		return &ChargeResult{
			Success:     false,
			FailureCode: "card_declined",
			Retryable:   false,
		}, nil

	case "insufficient_funds":
		return &ChargeResult{
			Success:     false,
			FailureCode: "insufficient_funds",
			Retryable:   false,
		}, nil
	}

	// Deterministic outcomes based on amount suffix:
	// - Suffix matching FailAmountSuffix (default 99): card_declined failure
	// - Suffix matching SlowAmountSuffix (default 98): slow delay (default 30s) then succeeded
	// - Everything else: short random delay (default 200-1500ms) then succeeded
	amount := req.Amount
	if amount < 0 {
		amount = -amount
	}
	suffix := int(amount % 100)

	if suffix == s.cfg.FailAmountSuffix {
		return &ChargeResult{
			Success:     false,
			FailureCode: "card_declined",
			Retryable:   false,
		}, nil
	}

	if suffix == s.cfg.SlowAmountSuffix {
		if s.cfg.SlowDelay > 0 {
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(s.cfg.SlowDelay):
			}
		}
		return generateSuccessResult(), nil
	}

	// Random delay between minDelay and maxDelay
	delay := s.cfg.MinDelay
	if s.cfg.MaxDelay > s.cfg.MinDelay {
		diff := s.cfg.MaxDelay - s.cfg.MinDelay
		var b [8]byte
		_, _ = rand.Read(b[:])
		n := int64(binary.BigEndian.Uint64(b[:]) & 0x7FFFFFFFFFFFFFFF)
		delay = s.cfg.MinDelay + time.Duration(n%int64(diff))
	}

	if delay > 0 {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(delay):
		}
	}

	return generateSuccessResult(), nil
}

func generateSuccessResult() *ChargeResult {
	refBytes := make([]byte, 12)
	_, _ = rand.Read(refBytes)
	return &ChargeResult{
		Success:      true,
		ProcessorRef: fmt.Sprintf("sim_ch_%s", hex.EncodeToString(refBytes)),
		Retryable:    false,
	}
}
