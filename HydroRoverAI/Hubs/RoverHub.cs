using Microsoft.AspNetCore.SignalR; namespace HydroRoverAI.Hubs; public sealed class RoverHub:Hub { public Task RequestSnapshot()=>Clients.Caller.SendAsync("RoverSnapshot",DateTime.UtcNow); }
