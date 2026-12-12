package stats

import (
	"context"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/docker"
)

// DockerSamples reads Docker apps' containers for Service.Containers.
func DockerSamples(d *docker.Driver) func(ctx context.Context, workspaceID string) (map[string]*ContainerSample, error) {
	return func(ctx context.Context, workspaceID string) (map[string]*ContainerSample, error) {
		samples, err := d.SampleAll(ctx, workspaceID)
		if err != nil {
			return nil, err
		}
		out := make(map[string]*ContainerSample, len(samples))
		for id, c := range samples {
			out[id] = &ContainerSample{Status: c.Status, StartedAt: c.StartedAt, Restarts: c.Restarts,
				CPUPercent: c.CPUPercent, MemoryBytes: c.MemoryBytes, ProcessCount: c.ProcessCount}
		}
		return out, nil
	}
}
