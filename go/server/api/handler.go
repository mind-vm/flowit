package api

import (
	"net/http"

	"github.com/mind-vm/flowit/go/server/gen/flowit/v1/flowitv1connect"
)

// Services sind die Dienste, die Handler einhängt.
type Services struct {
	Flows   *FlowServer
	Catalog *CatalogServer
	Runs    *RunServer
}

// Handler hängt die drei Connect-Dienste in einen Mux (Pfade `/flowit.v1.<Service>/<Methode>`). Connect, gRPC und
// gRPC-Web gehen alle; der Browser nutzt Connect über HTTP/1.1 oder HTTP/2.
func Handler(s Services) *http.ServeMux {
	mux := http.NewServeMux()
	mux.Handle(flowitv1connect.NewFlowServiceHandler(s.Flows))
	mux.Handle(flowitv1connect.NewCatalogServiceHandler(s.Catalog))
	mux.Handle(flowitv1connect.NewRunServiceHandler(s.Runs))
	return mux
}
