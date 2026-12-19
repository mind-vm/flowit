package api

import (
	"context"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/structpb"

	"github.com/mind-vm/flowit/go/server/catalog"
	flowitv1 "github.com/mind-vm/flowit/go/server/gen/flowit/v1"
)

// CatalogServer bedient flowit.v1.CatalogService mit einem festen Katalog.
type CatalogServer struct {
	resp *flowitv1.GetCatalogResponse
}

// NewCatalogServer wandelt c einmal in die Antwort um.
func NewCatalogServer(c catalog.Catalog) (*CatalogServer, error) {
	resp := &flowitv1.GetCatalogResponse{}
	for _, p := range c.PinTypes {
		resp.PinTypes = append(resp.PinTypes, &flowitv1.PinType{Id: p.ID, Label: p.Label, Shape: p.Shape, Accepts: p.Accepts})
	}
	for _, t := range c.Templates {
		data, err := structpb.NewStruct(t.Data)
		if err != nil {
			return nil, err
		}
		resp.Templates = append(resp.Templates, &flowitv1.NodeTemplate{
			Id: t.ID, Category: t.Category, Title: t.Title, Keywords: t.Keywords, Data: data,
		})
	}
	return &CatalogServer{resp: resp}, nil
}

func (s *CatalogServer) GetCatalog(context.Context, *connect.Request[flowitv1.GetCatalogRequest]) (*connect.Response[flowitv1.GetCatalogResponse], error) {
	return connect.NewResponse(s.resp), nil
}
