// Package api sind die Connect-Dienste der Flowit-App (FL-98): FlowService (Speicher), CatalogService (Bausteine der
// Engine) und RunService (Läufe der Go-Engine als Server-Stream). Handler baut alle drei zu einem http.Handler.
package api

import (
	"context"
	"errors"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	flowitv1 "github.com/mind-vm/flowit/go/server/gen/flowit/v1"
	"github.com/mind-vm/flowit/go/server/store"
)

// FlowServer bedient flowit.v1.FlowService.
type FlowServer struct {
	Store *store.Store
}

func toFlow(r store.Record) *flowitv1.Flow {
	return &flowitv1.Flow{
		Id:           r.ID,
		Name:         r.Name,
		Mode:         r.Mode,
		DocumentJson: string(r.Document),
		CreatedAt:    timestamppb.New(r.CreatedAt),
		UpdatedAt:    timestamppb.New(r.UpdatedAt),
	}
}

func toSummary(r store.Record) *flowitv1.FlowSummary {
	n, e := r.Counts()
	return &flowitv1.FlowSummary{
		Id:        r.ID,
		Name:      r.Name,
		Mode:      r.Mode,
		NodeCount: int32(n),
		EdgeCount: int32(e),
		UpdatedAt: timestamppb.New(r.UpdatedAt),
	}
}

// storeErr übersetzt Fehler des Speichers in Connect-Codes.
func storeErr(err error) error {
	if errors.Is(err, store.ErrNotFound) {
		return connect.NewError(connect.CodeNotFound, err)
	}
	return connect.NewError(connect.CodeInvalidArgument, err)
}

func (s *FlowServer) ListFlows(context.Context, *connect.Request[flowitv1.ListFlowsRequest]) (*connect.Response[flowitv1.ListFlowsResponse], error) {
	list := s.Store.List()
	out := make([]*flowitv1.FlowSummary, len(list))
	for i, r := range list {
		out[i] = toSummary(r)
	}
	return connect.NewResponse(&flowitv1.ListFlowsResponse{Flows: out}), nil
}

func (s *FlowServer) GetFlow(_ context.Context, req *connect.Request[flowitv1.GetFlowRequest]) (*connect.Response[flowitv1.GetFlowResponse], error) {
	r, err := s.Store.Get(req.Msg.GetId())
	if err != nil {
		return nil, storeErr(err)
	}
	return connect.NewResponse(&flowitv1.GetFlowResponse{Flow: toFlow(r)}), nil
}

func (s *FlowServer) CreateFlow(_ context.Context, req *connect.Request[flowitv1.CreateFlowRequest]) (*connect.Response[flowitv1.CreateFlowResponse], error) {
	r, err := s.Store.Create(req.Msg.GetName(), req.Msg.GetMode(), []byte(req.Msg.GetDocumentJson()))
	if err != nil {
		return nil, storeErr(err)
	}
	return connect.NewResponse(&flowitv1.CreateFlowResponse{Flow: toFlow(r)}), nil
}

func (s *FlowServer) UpdateFlow(_ context.Context, req *connect.Request[flowitv1.UpdateFlowRequest]) (*connect.Response[flowitv1.UpdateFlowResponse], error) {
	r, err := s.Store.Update(req.Msg.GetId(), req.Msg.GetName(), []byte(req.Msg.GetDocumentJson()))
	if err != nil {
		return nil, storeErr(err)
	}
	return connect.NewResponse(&flowitv1.UpdateFlowResponse{Flow: toFlow(r)}), nil
}

func (s *FlowServer) DeleteFlow(_ context.Context, req *connect.Request[flowitv1.DeleteFlowRequest]) (*connect.Response[flowitv1.DeleteFlowResponse], error) {
	if err := s.Store.Delete(req.Msg.GetId()); err != nil {
		return nil, storeErr(err)
	}
	return connect.NewResponse(&flowitv1.DeleteFlowResponse{}), nil
}
