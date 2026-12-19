module github.com/mind-vm/flowit/go/server

go 1.24.0

require (
	connectrpc.com/connect v1.19.2
	github.com/mind-vm/flowit/go/engine v0.3.0
	google.golang.org/protobuf v1.36.12
)

tool (
	connectrpc.com/connect/cmd/protoc-gen-connect-go
	google.golang.org/protobuf/cmd/protoc-gen-go
)
