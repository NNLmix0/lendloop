import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Uploads that never got attached to a listing (the form was abandoned, or a
// photo was replaced before saving).
crons.hourly("delete unused photo uploads", { minuteUTC: 17 }, internal.photos.deleteUnused);

export default crons;
