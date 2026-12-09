import express from "express";
import cors from "cors";
import { MongoClient, ObjectId } from "mongodb";
import "dotenv/config";
import Stripe from "stripe";

const PORT = process.env.PORT || 5000;
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

const app = express();

app.use(cors());
app.use(express.json());

const client =
  new MongoClient(`mongodb://${process.env.DB_USER}:${process.env.DB_PASSWORD}@ac-khznulz-shard-00-00.prdzdmt.mongodb.net:27017,ac-khznulz-shard-00-01.prdzdmt.mongodb.net:27017,ac-khznulz-shard-00-02.prdzdmt.mongodb.net:27017/?ssl=true&replicaSet=atlas-12cy19-shard-0&authSource=admin
`);

export async function connectToMongoDB() {
  try {
    await client.connect();
    console.log("You successfully connected to MongoDB!");
    return client;
  } catch (err) {
    console.dir(err);
  }
}
const connectClient = await connectToMongoDB();
const database = connectClient.db("equipmentDB");

const usersCollection = database.collection("user");
const sessionsCollection = database.collection("session");
const equipmentsCollection = database.collection("equipments");
const bookingsCollection = database.collection("bookings");
const favoritesCollection = database.collection("favorites");
const paymentsCollection = database.collection("payments");

await paymentsCollection.createIndex({ stripeSessionId: 1 }, { unique: true });

// verifyToken:
const verifyToken = async (req, res, next) => {
  // console.log('the token is.....', req.url, req.headers)

  // 1: authorization e header right ki na,
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    res.status(401).send({ message: "Unauthorized" });
    return;
  }
  // 2: token ache ki na,
  const token = authHeader.split(" ")[1];
  if (!token) {
    res.status(401).send({ message: "Unauthorized" });
    return;
  }
  // 3: token ta session er sathe match kore ki na,
  const query = { token };
  const session = await sessionsCollection.findOne(query);
  if (!session) {
    res.status(401).send({ message: "Unauthorized" });
    return;
  }

  // 4: userId session id er sathe match ki na,
  const userId = session.userId;
  const userQuery = { _id: new ObjectId(userId) };
  const user = await usersCollection.findOne(userQuery);
  if (!user) {
    res.status(401).send({ message: "Unauthorized" });
    return;
  }

  // console.log(user, "the token is...");
  req.user = user;
  next();
};
// verify customer:
const verifyCustomer = async (req, res, next) => {
  if (req.user.role !== "customer") {
    res.status(403).send({ message: "Forbidden" });
    return;
  }
  next();
};
// verify owner:
const verifyOwner = (req, res, next) => {
  if (req.user.role !== "owner") {
    res.status(403).send({ message: "Forbidden" });
    return;
  }
  next();
};
// verify admin:
const verifyAdmin = async (req, res, next) => {
  if (req.user.role !== "admin") {
    res.status(403).send({ message: "Forbidden" });
    return;
  }
  next();
};
// verify owner or admin:
const verifyOwnerOrAdmin = (req, res, next) => {
  if (!["owner", "admin"].includes(req.user.role)) {
    return res.status(403).send({ message: "Forbidden" });
  }
  next();
};

app.get("/", async (req, res) => {
  res.send({ msg: "The equipment is fine!" });
});

// users related apis::::::::::::::::::::::::::::::::::::::
app.get("/users", verifyToken, verifyAdmin, async (req, res) => {
  const result = await usersCollection.find({}).toArray();
  res.send(result);
  // console.log(result, "The all users is...");
});

// equipments related apis::::::::::::::::::::::::::::::::::
app.post("/equipments", verifyToken, verifyOwner, async (req, res) => {
  const data = {
    ...req.body,
    status: "pending", //1st of all pending if admin approve then show ui
    dateEquipment: new Date().toISOString(),
  };
  const result = await equipmentsCollection.insertOne(data);
  res.send(result);
  //   console.log(result, "the post equipment is...");
});
app.get(
  "/equipments/owner/:email",
  verifyToken,
  verifyOwnerOrAdmin,
  async (req, res) => {
    const email = req.params.email;
    const query = { ownerEmail: email };

    if (req.user.role === "owner" && req.params.email !== req.user.email) {
      return res.status(403).send({ message: "Forbidden" });
    }
    const result = await equipmentsCollection
      .find(query)
      .sort({ dateEquipment: -1 })
      .toArray();
    res.send(result);
    // console.log(result, 'specefiq owner all equepments')
  },
);
app.get("/equipments", async (req, res) => {
  const query = { status: "approved" };

  if (req.query) {
    if (req.query.name) {
      query.name = req.query.name;
    }
    if (req.query.rentalType) {
      query.rentalType = req.query.rentalType;
    }
    if (req.query.category && req.query.category !== "All Categories") {
      query.category = req.query.category;
    }
    if (req.query.minPrice || req.query.maxPrice) {
      query.price = {};

      if (req.query.minPrice) {
        query.price.$gte = Number(req.query.minPrice);
      }

      if (req.query.maxPrice) {
        query.price.$lte = Number(req.query.maxPrice);
      }
    }
    if (req.query.availability === "available") {
      query.quantity = { $gt: 0 };
    }

    if (req.query.availability === "unavailable") {
      query.quantity = { $lte: 0 };
    }
    if (req.query.search) {
      query.$or = [
        { name: { $regex: req.query.search, $options: "i" } },
        { location: { $regex: req.query.search, $options: "i" } },
      ];
    }
  }
  let sortOption = { dateEquipment: -1 };

  if (req.query.sort === "price-asc") {
    sortOption = { price: 1 };
  } else if (req.query.sort === "price-desc") {
    sortOption = { price: -1 };
  } else if (req.query.sort === "recently-added") {
    sortOption = { _id: -1 };
  }

  // 3. Pagination
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 6));

  // kotogulo Data Skip hobe
  const skip = (page - 1) * limit;

  // 4. Total Matching Equipment
  const total = await equipmentsCollection.countDocuments(query);

  const result = await equipmentsCollection
    .find(query)
    .sort(sortOption)
    .skip(skip)
    .limit(limit)
    .toArray();

  // 6. Total Pages
  const totalPages = Math.ceil(total / limit);

  // 7. Response
  res.send({
    success: true,
    equipments: result,
    pagination: {
      total,
      page,
      limit,
      totalPages,
    },
  });

  // console.log(result, 'all equepments')
});
// get api for admin
app.get("/admin/equipments", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const query = {};

    // Pagination
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 6));
    const skip = (page - 1) * limit;

    const total = await equipmentsCollection.countDocuments(query);

    const equipments = await equipmentsCollection
      .find(query)
      .sort({ dateEquipment: -1 })
      .skip(skip)
      .limit(limit)
      .toArray();

    res.send({
      success: true,
      equipments,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    res.status(500).send({ success: false, message: "Server error" });
  }
});

// equipment delete api: reuse for admin can deleted:
app.delete(
  "/equipments/:id",
  verifyToken,
  verifyOwnerOrAdmin,
  async (req, res) => {
    const id = req.params.id;
    const query = { _id: new ObjectId(id) };

    // owner tar nijer create kora equipment delete korte parbe
    if (req.user.role === "owner") {
      query.ownerId = req.user._id.toString();
    }
    const result = await equipmentsCollection.deleteOne(query);
    res.send({ success: result.deletedCount > 0 });
  },
);
// equipment update api:
app.patch(
  "/equipments/:id",
  verifyToken,
  verifyOwnerOrAdmin,
  async (req, res) => {
    const id = req.params.id;
    const updatedData = req.body;
    const result = await equipmentsCollection.updateOne(
      { _id: new ObjectId(id) },
      { $set: updatedData },
    );
    res.send(result);
  },
);

// featured related api::::::::::::::::::::::::::::::::::::
app.get("/featured-equipments", async (req, res) => {
  const result = await equipmentsCollection
    .find({ status: "approved" })
    .sort({ dateEquipment: -1 })
    .limit(6)
    .toArray();
  res.send(result);
});
// category related api::::::::::::::::::::::::::::::::::::
app.get("/category-equipments", async (req, res) => {
  const result = await equipmentsCollection.distinct("category");
  res.send(result);
});
app.get("/equipments/:id", verifyToken, async (req, res) => {
  const id = req.params.id;
  const query = { _id: new ObjectId(id) };
  const result = await equipmentsCollection.findOne(query);
  // console.log(result);
  res.send(result);
});

// bookings related apis:::::::::::::::::::::::::::::::::::
app.post("/bookings", verifyToken, verifyCustomer, async (req, res) => {
  const {
    equipmentId,
    customerId,
    customerName,
    customerEmail,

    startDate,
    endDate,
    quantity,
    contactPhone,
    deliveryAddress,
    specialInstructions,
  } = req.body;

  let session;
  let result;

  try {
    // 1. Required field validation
    if (
      !equipmentId ||
      !customerId ||
      !startDate ||
      !endDate ||
      quantity === undefined ||
      quantity === null ||
      quantity === "" ||
      !contactPhone ||
      !deliveryAddress
    ) {
      return res.status(400).send({
        success: false,
        message: "Please provide all required information",
      });
    }

    // 2. Validate equipment ID
    if (!ObjectId.isValid(equipmentId)) {
      return res.status(400).send({
        success: false,
        message: "Invalid equipment ID",
      });
    }

    const equipmentObjectId = new ObjectId(equipmentId);

    // 3. Find equipment
    const equipment = await equipmentsCollection.findOne({
      _id: equipmentObjectId,
    });

    if (!equipment) {
      return res.status(404).send({
        success: false,
        message: "Equipment not found",
      });
    }

    // 4. Validate quantity
    const requestedQuantity = Number(quantity);

    if (
      !Number.isInteger(requestedQuantity) ||
      requestedQuantity < 1 ||
      requestedQuantity > 100 ||
      requestedQuantity > equipment.quantity
    ) {
      return res.status(400).send({
        success: false,
        message: "Invalid equipment quantity",
      });
    }

    // 5. Validate dates
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;

    if (!datePattern.test(startDate) || !datePattern.test(endDate)) {
      return res.status(400).send({
        success: false,
        message: "Invalid date format",
      });
    }

    const start = new Date(`${startDate}T00:00:00Z`);
    const end = new Date(`${endDate}T00:00:00Z`);

    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      end <= start
    ) {
      return res.status(400).send({
        success: false,
        message: "Please select valid dates",
      });
    }

    // 6. Calculate rental days
    const rentalDays = Math.round(
      (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24),
    );

    // 7. Calculate price
    const periodDays = {
      daily: 1,
      weekly: 7,
      monthly: 30,
    };

    const rentalPeriod = periodDays[equipment.rentalType];

    if (!rentalPeriod) {
      return res.status(400).send({
        success: false,
        message: "Invalid rental type",
      });
    }

    const pricePerDay = Number(equipment.price) / rentalPeriod;

    const totalAmount = Number(
      (pricePerDay * rentalDays * requestedQuantity).toFixed(2),
    );

    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
      return res.status(400).send({
        success: false,
        message: "Invalid booking amount",
      });
    }

    // 8. Create booking object
    // equipment-এর ownerEmail দিয়ে owner-কে খোঁজা
    const owner = await usersCollection.findOne({
      email: equipment.ownerEmail,
    });
    const bookingData = {
      equipmentId: equipment._id.toString(),
      equipmentName: equipment.name,

      ownerId: equipment.ownerId,
      ownerName: owner?.name,
      ownerEmail: equipment.ownerEmail,

      customerId,
      customerName,
      customerEmail,

      startDate,
      endDate,
      rentalDays,
      quantity: requestedQuantity,

      price: Number(equipment.price),
      rentalType: equipment.rentalType,
      totalAmount,

      contactPhone,
      deliveryAddress,
      specialInstructions: specialInstructions || "",

      bookingStatus: "pending",
      paymentStatus: "unpaid",
      createdAt: new Date(),
    };

    // 9. Start transaction
    session = client.startSession();

    await session.withTransaction(async () => {
      // Check stock and decrease quantity
      const stockUpdate = await equipmentsCollection.updateOne(
        {
          _id: equipmentObjectId,
          quantity: { $gte: requestedQuantity },
        },
        {
          $inc: {
            quantity: -requestedQuantity,
          },
        },
        { session },
      );

      if (stockUpdate.modifiedCount === 0) {
        throw new Error("INSUFFICIENT_STOCK");
      }

      // Insert booking
      result = await bookingsCollection.insertOne(bookingData, {
        session,
      });

      return result;
    });

    // 10. Send response
    res.status(201).send({
      success: true,
      insertedId: result.insertedId,
    });
  } catch (error) {
    console.error("Booking error:", error);

    if (error.message === "INSUFFICIENT_STOCK") {
      return res.status(400).send({
        success: false,
        message: "Not enough equipment available",
      });
    }

    res.status(500).send({
      success: false,
      message: "Failed to create booking",
    });
  } finally {
    if (session) {
      await session.endSession();
    }
  }
});

app.get("/bookings", verifyToken, async (req, res) => {
  const query = {};
  if (req.query.customerId) {
    if (
      req.query.customerId !== req.user._id.toString() &&
      req.user.role !== "admin"
    )
      return res.status(403).send({ success: false, message: "Forbidden" });

    query.customerId = req.query.customerId;
  }
  if (req.query.ownerId) {
    // query-র ownerId, token-এর user-এর id-র সাথে মিলছে কিনা
    if (
      req.query.ownerId !== req.user._id.toString() &&
      req.user.role !== "admin"
    )
      return res.status(403).send({ message: "Forbidden" });

    query.ownerId = req.query.ownerId;
  }
  // Pagination
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = 5;
  const skip = (page - 1) * limit;

  // Total bookings count
  const totalBookings = await bookingsCollection.countDocuments(query);

  // total customer customer
  const totalCustomers = (
    await bookingsCollection.distinct("customerId", query)
  ).length;
  // Calculate total pages
  const totalPages = Math.ceil(totalBookings / limit);

  const result = await bookingsCollection
    .find(query)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  res.send({
    success: true,
    bookings: result,
    currentPage: page,
    totalPages,
    totalBookings,
    totalCustomers,
  });
});
app.get("/bookings/:id", verifyToken, async (req, res) => {
  const { id } = req.params;

  const userId = req.user._id.toString();
  const query = { _id: new ObjectId(id) };
  const booking = await bookingsCollection.findOne(query);

  if (
    req.user.role !== "admin" &&
    booking.customerId !== userId &&
    booking.ownerId !== userId
  ) {
    return res.status(403).send({ success: false, message: "Forbidden" });
  }

  res.send({
    success: true,
    booking,
  }); // object
});

// payments related api::::::::::::::::::::::::::::::::::::
app.post("/payments/verify", verifyToken, verifyCustomer, async (req, res) => {
  try {
    const { sessionId } = req.body;

    if (!sessionId) {
      return res.status(400).send({
        success: false,
        message: "Session ID is required",
      });
    }

    // 1. Retrieve actual Stripe Checkout Session
    const checkoutSession = await stripe.checkout.sessions.retrieve(sessionId);

    // 2. Check payment status
    if (checkoutSession.payment_status !== "paid") {
      return res.status(400).send({
        success: false,
        message: "Payment is not completed",
      });
    }

    // 3. Get booking information from Stripe metadata
    const { bookingId, customerId } = checkoutSession.metadata || {};

    if (!bookingId || !customerId || !ObjectId.isValid(bookingId)) {
      return res.status(400).send({
        success: false,
        message: "Invalid booking information",
      });
    }

    // 4. Find booking
    const booking = await bookingsCollection.findOne({
      _id: new ObjectId(bookingId),
    });

    if (!booking) {
      return res.status(404).send({
        success: false,
        message: "Booking not found",
      });
    }

    // 5. Verify customer and booking information
    if (
      booking.customerId !== customerId ||
      checkoutSession.client_reference_id !== bookingId ||
      checkoutSession.mode !== "payment"
    ) {
      return res.status(400).send({
        success: false,
        message: "Booking verification failed",
      });
    }

    // 6. Verify amount and currency
    const expectedAmount = Math.round(booking.totalAmount * 100);

    if (
      checkoutSession.amount_total !== expectedAmount ||
      checkoutSession.currency !== "usd"
    ) {
      return res.status(400).send({
        success: false,
        message: "Payment amount verification failed",
      });
    }

    // 7. Prevent duplicate payment
    const existingPayment = await paymentsCollection.findOne({
      stripeSessionId: sessionId,
    });

    if (existingPayment) {
      return res.send({
        success: true,
        message: "Payment already verified",
      });
    }

    if (booking.paymentStatus === "paid") {
      return res.status(400).send({
        success: false,
        message: "Booking is already paid",
      });
    }

    // 8. Update booking
    await bookingsCollection.updateOne(
      {
        _id: new ObjectId(bookingId),
        paymentStatus: "unpaid",
      },
      {
        $set: {
          paymentStatus: "paid",
          paidAt: new Date(),
          stripeSessionId: sessionId,
        },
      },
    );

    // 9. Save payment record
    await paymentsCollection.insertOne({
      bookingId: bookingId,
      customerId: booking.customerId,
      ownerId: booking.ownerId,
      equipmentId: booking.equipmentId,
      stripeSessionId: sessionId,
      paymentIntentId: checkoutSession.payment_intent,
      amount: checkoutSession.amount_total / 100,
      currency: checkoutSession.currency,
      paymentStatus: "paid",
      paymentMethod: "card",
      createdAt: new Date(),
    });

    return res.send({
      success: true,
      message: "Payment verified successfully",
    });
  } catch (error) {
    console.error("Payment verification error:", error);

    res.status(500).send({
      success: false,
      message: "Payment verification failed",
    });
  }
});

// favorites related apis:::::::::::::::::::::::::::::::::::
app.post("/favorites", verifyToken, verifyCustomer, async (req, res) => {
  const data = req.body;
  // Check already favorite
  const existingFavorite = await favoritesCollection.findOne({
    customerId: data.customerId,
    equipmentId: data.equipmentId,
  });
  if (existingFavorite) {
    return res.status(409).send({
      success: false,
      message: "You have already added this equipment to favorites",
    });
  }
  const favoriteData = {
    ...data,
    createdAt: new Date(),
  };
  const result = await favoritesCollection.insertOne(favoriteData);
  res.send(result);
});
// already favorites ki na?!
app.get("/favorites/check", verifyToken, async (req, res) => {
  const { customerId, equipmentId } = req.query;

  const favorite = await favoritesCollection.findOne({
    customerId,
    equipmentId,
  });

  res.send({
    isFavorite: !!favorite,
  });
});
// show all favorites:
app.get("/favorites", verifyToken, verifyCustomer, async (req, res) => {
  const query = {};
  if (req.query.customerId) {
    query.customerId = req.query.customerId;
  }
  const result = await favoritesCollection
    .find(query)
    .sort({ createdAt: -1 })
    .toArray();
  res.send(result);
});
// delete favorites:
app.delete("/favorites/:id", verifyToken, verifyCustomer, async (req, res) => {
  const id = req.params.id;
  const query = { _id: new ObjectId(id) };
  const result = await favoritesCollection.deleteOne(query);
  res.send(result);
});

// admin related all apis: Approve / Reject :::::::::::::::::admin:::::::::::::::::
app.patch(
  "/equipments/:id/status",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    const { status } = req.body;

    if (!["pending", "approved", "rejected"].includes(status)) {
      // er baire status hobe na
      return res
        .status(400)
        .send({ success: false, message: "Invalid status" });
    }

    const result = await equipmentsCollection.updateOne(
      { _id: new ObjectId(req.params.id) },
      { $set: { status } },
    );

    res.send({ success: result.matchedCount > 0 });
  },
);
// admin related apis:
app.get("/admin/rentals", verifyToken, verifyAdmin, async (req, res) => {
  const page = Number(req.query.page) || 1;
  const limit = 5;

  const totalBookings = await bookingsCollection.countDocuments();

  const bookings = await bookingsCollection
    .find()
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(limit)
    .toArray();

  res.send({
    bookings,
    totalBookings,
    currentPage: page,
    totalPages: Math.ceil(totalBookings / limit),
  });
});

app.patch("/admin/rentals/:id", verifyToken, verifyAdmin, async (req, res) => {
  const { status } = req.body;
  const query = { _id: new ObjectId(req.params.id) };

  // 1. ei 3 tar baire status neya hobe na
  if (!["confirmed", "completed", "cancelled"].includes(status)) {
    return res.status(400).send({ success: false, message: "Invalid status" });
  }

  // 2. booking status changes
  const result = await bookingsCollection.updateOne(query, {
    $set: { bookingStatus: status },
  });

  // 3 cancel ba complete hole stock ferot deya
  if (result.modifiedCount > 0 && status !== "confirmed") {
    const booking = await bookingsCollection.findOne(query);

    await equipmentsCollection.updateOne(
      { _id: new ObjectId(booking.equipmentId) },
      { $inc: { quantity: booking.quantity } },
    );
  }

  res.send({ success: result.modifiedCount > 0 });
});

// user role base with betterauth additionalFields:
app.patch("/users/:id/role", verifyToken, verifyAdmin, async (req, res) => {
  // role egulor baire hobe na:
  if (!["customer", "owner", "admin"].includes(req.body.role)) {
    return res.status(400).send({ message: "Invalid role" });
  }
  const id = req.params.id;
  const query = { _id: new ObjectId(id) };
  const updatedDoc = {
    $set: { role: req.body.role },
  };
  const result = await usersCollection.updateOne(query, updatedDoc);
  res.send(result);
});

// :::::::::::::::::::::admin analytics::::::::::::::::::::://
// Admin Analytics
// Admin Analytics
app.get("/admin/analytics", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const [
      totalUsers,
      totalEquipments,
      totalBookings,
      pendingApprovals,
      completedRentals,
      revenueResult,
    ] = await Promise.all([
      usersCollection.countDocuments(),

      equipmentsCollection.countDocuments(),

      bookingsCollection.countDocuments(),

      equipmentsCollection.countDocuments({
        status: "pending",
      }),

      bookingsCollection.countDocuments({
        bookingStatus: "completed",
      }),

      paymentsCollection
        .aggregate([
          {
            $match: {
              paymentStatus: "paid",
            },
          },
          {
            $group: {
              _id: null,
              totalRevenue: {
                $sum: "$amount",
              },
            },
          },
        ])
        .toArray(),
    ]);

    const totalRevenue = revenueResult[0]?.totalRevenue || 0;

    res.send({
      success: true,
      analytics: {
        totalUsers,
        totalEquipments,
        totalBookings,
        pendingApprovals,
        completedRentals,
        totalRevenue,
      },
    });
  } catch (error) {
    console.error("Admin analytics error:", error);

    res.status(500).send({
      success: false,
      message: "Failed to fetch analytics",
    });
  }
});

// monthly bookings for charts:
app.get(
  "/admin/monthly-bookings",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const result = await bookingsCollection
        .aggregate([
          {
            $group: {
              _id: {
                year: { $year: { $toDate: "$createdAt" } },
                month: { $month: { $toDate: "$createdAt" } },
              },
              totalBookings: { $sum: 1 },
            },
          },
          { $sort: { "_id.year": 1, "_id.month": 1 } },
        ])
        .toArray();

      const monthlyBookings = result.map((item) => ({
        year: item._id.year,
        month: item._id.month,
        totalBookings: item.totalBookings,
      }));

      res.send({ success: true, monthlyBookings });
    } catch (error) {
      console.error("Monthly bookings error:", error);
      res.status(500).send({
        success: false,
        message: "Failed to fetch monthly bookings",
      });
    }
  },
);

// :::::::::::::::::::::owner analytics:::::::::::::::::::::://
// Owner Analytics
app.get("/owner/analytics", verifyToken, verifyOwner, async (req, res) => {
  try {
    // Logged-in owner's ID
    const ownerId = req.user._id.toString();

    // Total Listed Equipment
    const totalListedEquipment = await equipmentsCollection.countDocuments({
      ownerId: ownerId,
    });
    // Completed Rentals
    const completedRentals = await bookingsCollection.countDocuments({
      ownerId,
      bookingStatus: "completed",
    });
    // Total Earnings
    const earningsResult = await paymentsCollection
      .aggregate([
        {
          $match: {
            ownerId,
            paymentStatus: "paid",
          },
        },
        {
          $group: {
            _id: null,
            totalEarnings: {
              $sum: "$amount",
            },
          },
        },
      ])
      .toArray();

    const totalEarnings = earningsResult[0]?.totalEarnings || 0;

    const monthlyEarnings = await paymentsCollection
      .aggregate([
        { $match: { ownerId, paymentStatus: "paid" } },
        {
          $group: {
            _id: {
              year: { $year: { date: "$createdAt", timezone: "Asia/Dhaka" } },
              month: { $month: { date: "$createdAt", timezone: "Asia/Dhaka" } },
            },
            totalEarnings: {
              $sum: "$amount",
            },
          },
        },
        {
          $sort: {
            "_id.year": 1,
            "_id.month": 1,
          },
        },
      ])
      .toArray();

    res.send({
      success: true,
      analytics: {
        totalListedEquipment,
        completedRentals,
        totalEarnings,
        monthlyEarnings,
      },
    });
  } catch (error) {
    console.error("Owner analytics error:", error);

    res.status(500).send({
      success: false,
      message: "Failed to fetch owner analytics",
    });
  }
});

app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});

export default app;
