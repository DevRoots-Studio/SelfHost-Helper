package runtimes

import (
	"context"
	"fmt"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

// Providers hands each plan to the provider for its runtime (node, python …).
type Providers map[string]native.RuntimeProvider

// Ensure finds or installs a plan's runtime; with none, commands come from the PATH as they are.
func (p Providers) Ensure(ctx context.Context, spec *contract.PlanRuntime, opts native.RuntimeOptions) (*native.Runtime, error) {
	if spec == nil {
		return native.NewRuntime("system", "", "system", nil, nil), nil
	}
	provider, ok := p[spec.Name]
	if !ok {
		return nil, fmt.Errorf("The %s runtime isn't supported yet", spec.Name)
	}
	return provider.Ensure(ctx, spec, opts)
}
